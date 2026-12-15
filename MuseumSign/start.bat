@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

rem 便携运行时优先：把打包好的 runtime 解压到本目录，没装 Python 的机器也能跑
set "PY=.venv\Scripts\python.exe"
if exist "runtime\python.exe" set "PY=runtime\python.exe"

if not exist "%PY%" (
  echo.
  echo [缺少运行环境] 还没有可用的 Python。
  echo   方式一：双击 setup.bat 安装一次依赖（需要 Python 3.12 64 位）。
  echo   方式二：把「博物馆手语便携运行时.zip」解压到本目录，得到 runtime 文件夹，不用装 Python。
  echo.
  pause
  exit /b 1
)

netstat -ano | findstr ":8765" | findstr "LISTENING" >nul
if not errorlevel 1 (
  echo.
  echo [端口已占用] 8765 上已经有一个服务在跑。
  echo   如果那是之前开的手语服务窗口，直接打开 http://127.0.0.1:8765/ 使用即可；
  echo   如果是别的程序占用了 8765，先关掉它，再运行本文件。
  echo.
  pause
  exit /b 1
)

echo.
echo 正在启动手语服务：http://127.0.0.1:8765/
echo 首次启动要加载模型，约 10 秒；看到「本地手语问答页面」后再回展厅刷新。
echo 这个窗口要一直开着，关掉就等于停掉服务（Ctrl+C 停止）。
echo.

"%PY%" -u -m app.server
echo.
echo [服务已停止] 如果上方有报错，把这段窗口内容截图反馈即可。
pause
