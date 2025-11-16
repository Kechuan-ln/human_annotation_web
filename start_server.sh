#!/bin/bash

# 统一标注工具 - 启动脚本

PORT_BACKEND=8082
PORT_FRONTEND=8083

echo "========================================="
echo "统一Mocap+假肢标注工具"
echo "========================================="
echo ""

# 检查Python环境
if ! command -v python3 &> /dev/null; then
    echo "❌ Python3 未安装！"
    echo "请先安装Python 3.10或更高版本"
    exit 1
fi

echo "✓ Python版本: $(python3 --version)"

# 检查依赖
echo ""
echo "检查后端依赖..."
if ! python3 -c "import flask" 2>/dev/null; then
    echo "⚠️ Flask未安装，正在安装依赖..."
    pip3 install -r backend/requirements.txt
fi

echo "✓ 后端依赖已安装"

# 启动后端API服务器
echo ""
echo "启动后端API服务器..."
echo "端口: $PORT_BACKEND"

cd backend
python3 api.py &
BACKEND_PID=$!

cd ..

# 等待后端启动
sleep 2

# 启动前端Web服务器
echo ""
echo "启动前端Web服务器..."
echo "端口: $PORT_FRONTEND"

python3 -m http.server $PORT_FRONTEND &
FRONTEND_PID=$!

# 等待前端启动
sleep 1

echo ""
echo "========================================="
echo "✓ 服务器已启动！"
echo "========================================="
echo ""
echo "后端API: http://localhost:$PORT_BACKEND"
echo "前端界面: http://localhost:$PORT_FRONTEND"
echo ""
echo "在浏览器中访问："
echo "  http://localhost:$PORT_FRONTEND"
echo ""
echo "按 Ctrl+C 停止服务器"
echo "========================================="
echo ""

# 捕获退出信号，清理进程
trap "echo ''; echo '正在停止服务器...'; kill $BACKEND_PID $FRONTEND_PID 2>/dev/null; echo '服务器已停止'; exit 0" INT TERM

# 等待
wait
