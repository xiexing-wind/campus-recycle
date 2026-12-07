@echo off
chcp 65001 >nul
title 校园循环社 - 预览服务
echo 正在启动预览服务...
echo.
echo   预览台:  http://127.0.0.1:8790/preview/index.html
echo.
echo 关闭这个窗口就停止预览服务。
echo.
start "" "http://127.0.0.1:8790/preview/index.html"
"D:\PY2\Anaconda3\python.exe" -m http.server 8790 --bind 127.0.0.1 --directory "%~dp0"
pause
