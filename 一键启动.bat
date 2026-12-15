@echo off
chcp 65001 >nul
title 智识千面 · 有声无界 —— 一键启动
cd /d "%~dp0"

echo ================================================
echo   智识千面 · 有声无界   数字博物馆平台
echo ================================================
echo.

if not exist "3d-museum\node_modules" (
  echo [1/3] 首次运行，安装前端依赖...
  pushd 3d-museum
  call npm install
  popd
) else (
  echo [1/3] 前端依赖已就绪
)

echo [2/3] 启动手语讲解服务（新窗口，端口 8765）...
if exist "MuseumSign\runtime\python.exe" (
  start "手语讲解服务 8765" cmd /k "cd /d %~dp0MuseumSign && start.bat"
) else if exist "MuseumSign\.venv\Scripts\python.exe" (
  start "手语讲解服务 8765" cmd /k "cd /d %~dp0MuseumSign && start.bat"
) else (
  echo     未检测到手语运行环境，手语服务先跳过。
  echo     需要手语演示时：把「博物馆手语便携运行时.zip」解压到 MuseumSign 目录，
  echo     或进入 MuseumSign 双击 setup.bat 安装一次，再重新运行本脚本。
)

echo [3/3] 启动展厅前端与问答后端（本窗口，端口 5173 / 8300）...
echo.
echo   展厅入口：http://127.0.0.1:5173/hall.html
echo   馆藏图鉴：http://127.0.0.1:5173/index.html
echo.
echo   关闭本窗口即停止前端与后端；手语服务在另一个窗口单独关闭。
echo ================================================
echo.

pushd 3d-museum
call npm run dev:all
popd
