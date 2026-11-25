@echo off
cd /d "%~dp0"
cmd /k "codex --dangerously-bypass-hook-trust"
