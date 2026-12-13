from __future__ import annotations

from typing import Any

from app.config import ServiceError
from app.knowledge.llm_client import LLMClient
from app.knowledge.prompts import ANSWER_SYSTEM_PROMPT
from app.translation.repository import GlossRepository

USAGE_WORDS = ("用途", "用来", "用于", "用作", "有什么用", "做什么", "干什么", "盛水", "装水")
PERIOD_WORDS = ("哪个时期", "什么时期", "哪个文化", "什么文化", "年代", "朝代", "属于")
MATERIAL_WORDS = ("材质", "材料", "什么做", "用什么", "什么陶")
FINDSPOT_WORDS = ("哪里出土", "在哪出土", "出土地点", "哪里发现", "哪里挖")


def fallback_answer(question: str, entry: dict[str, Any]) -> str:
    title = entry["title"]
    if entry.get("source_status") == "user_provided_unverified":
        if any(word in question for word in ("馆藏", "收藏于", "哪个博物馆", "哪家博物馆", "在哪里展出")):
            return f"提供的解说素材未注明{title}的馆藏或展出地点。"
        if any(word in question for word in FINDSPOT_WORDS) and not entry.get("findspot"):
            return f"提供的解说素材未注明{title}的出土地点。"
        summary = entry["summary"].strip()
        # Keep the document's complete explanation, including its second
        # sentence. Prefix the title as context without rewriting its claims.
        return summary if title in summary else f"{title}：{summary}"
    if any(word in question for word in FINDSPOT_WORDS):
        findspot = entry.get("findspot", "")
        if not findspot or "未注明" in findspot:
            return f"现有资料未注明{title}的出土地点。"
        return f"{title}出土于{findspot}。"
    if any(word in question for word in USAGE_WORDS):
        topic = entry.get("topic_use", "")
        if not topic or "未注明" in topic:
            return f"现有资料未注明{title}的用途。"
        return f"资料记录的{title}用途或主题是：{topic}。"
    if any(word in question for word in PERIOD_WORDS):
        dating = entry.get("dating") or entry.get("period")
        if not dating:
            return f"现有资料未注明{title}的年代。"
        return f"{title}属于{dating}。"
    if any(word in question for word in MATERIAL_WORDS):
        material = entry.get("material")
        if not material:
            return f"现有资料未注明{title}的材质。"
        return f"{title}的材质是{material}。"
    return entry["summary"].strip()


def _sentence_count(value: str) -> int:
    text = value.strip()
    if not text:
        return 0
    count = sum(char in "。！？" for char in text)
    return count + (0 if text[-1] in "。！？" else 1)


def llm_answer(
    question: str,
    context: list[dict[str, Any]],
    repository: GlossRepository,
    client: LLMClient,
) -> tuple[str, list[str]]:
    allowed_ids = {entry["id"] for entry in context}
    signable_concepts = [*repository.canonical_glosses(), *(rule["term"] for rule in repository.rules)]
    payload = {
        "question": question,
        "museum_context": context,
        "allowed_source_ids": sorted(allowed_ids),
        "signable_concepts": signable_concepts,
    }
    for attempt in range(2):
        try:
            answer_obj = client.complete_json(ANSWER_SYSTEM_PROMPT, payload)
            # A single ID is an unambiguous serialization variant, not an
            # inferred citation. Unknown and empty IDs remain invalid.
            raw_ids = answer_obj.get("source_ids")
            if isinstance(raw_ids, str):
                answer_obj["source_ids"] = [raw_ids.strip()]
            elif isinstance(raw_ids, list) and all(isinstance(item, str) for item in raw_ids):
                answer_obj["source_ids"] = [item.strip() for item in raw_ids]
            answerable, answer_text, source_ids, clarification = validate_answer_result(answer_obj)
            if not answerable:
                raise ServiceError("not_answerable", clarification, source_ids=source_ids)
            if not source_ids or any(source_id not in allowed_ids for source_id in source_ids):
                raise ValueError("大模型没有引用允许的展品编号")
            return answer_text, list(dict.fromkeys(source_ids))
        except ServiceError:
            raise
        except (RuntimeError, ValueError, KeyError, TypeError) as error:
            if attempt:
                raise
            payload = {
                **payload,
                "validation_feedback": (
                    f"上次回答未通过校验：{error}。请重新依据museum_context回答，"
                    "answerable为true时必须从allowed_source_ids逐字复制至少一个真实编号到source_ids；"
                    "不要填写空数组或其他编号。"
                ),
            }
    raise RuntimeError("大模型回答校验未完成")


def validate_answer_result(value: dict[str, Any]) -> tuple[bool, str, list[str], str]:
    answerable = value.get("answerable")
    answer_text = value.get("answer_text", "")
    source_ids = value.get("source_ids", [])
    clarification = value.get("clarification", "")
    if not isinstance(answerable, bool):
        raise ValueError("answerable必须是布尔值")
    if not isinstance(answer_text, str) or not isinstance(clarification, str):
        raise ValueError("answer_text和clarification必须是字符串")
    if not isinstance(source_ids, list) or not all(isinstance(item, str) for item in source_ids):
        raise ValueError("source_ids必须是字符串数组")
    if answerable and not answer_text.strip():
        raise ValueError("answerable为true时answer_text不能为空")
    if not answerable and not clarification.strip():
        raise ValueError("answerable为false时必须说明clarification")
    return answerable, answer_text.strip(), source_ids, clarification.strip()
