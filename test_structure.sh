#!/bin/bash

# Task 1.1 测试脚本 - 验证项目结构

echo "========================================="
echo "Task 1.1: 项目结构验证"
echo "========================================="
echo ""

# 检查目录
echo "检查目录结构..."
DIRS=("css" "js" "backend" "data" "assets")
ALL_DIRS_EXIST=true

for dir in "${DIRS[@]}"; do
    if [ -d "$dir" ]; then
        echo "  ✓ $dir/"
    else
        echo "  ❌ $dir/ (缺失)"
        ALL_DIRS_EXIST=false
    fi
done

echo ""

# 检查HTML文件
echo "检查HTML文件..."
if [ -f "index.html" ]; then
    echo "  ✓ index.html"
    LINES=$(wc -l < index.html)
    echo "    行数: $LINES"
else
    echo "  ❌ index.html (缺失)"
fi

echo ""

# 检查CSS文件
echo "检查CSS文件..."
if [ -f "css/style.css" ]; then
    echo "  ✓ css/style.css"
    LINES=$(wc -l < css/style.css)
    echo "    行数: $LINES"
else
    echo "  ❌ css/style.css (缺失)"
fi

echo ""

# 检查JS配置文件
echo "检查JavaScript配置文件..."
if [ -f "js/config.js" ]; then
    echo "  ✓ js/config.js"
    LINES=$(wc -l < js/config.js)
    echo "    行数: $LINES"

    # 检查关键配置
    if grep -q "JOINT_CONFIG" js/config.js; then
        echo "    ✓ JOINT_CONFIG 定义存在"
    fi
    if grep -q "SKELETON_CONNECTIONS" js/config.js; then
        echo "    ✓ SKELETON_CONNECTIONS 定义存在"
    fi
    if grep -q "JOINT_COLORS" js/config.js; then
        echo "    ✓ JOINT_COLORS 定义存在"
    fi
else
    echo "  ❌ js/config.js (缺失)"
fi

echo ""

# 检查JS模块文件
echo "检查JavaScript模块文件..."
JS_FILES=("utils.js" "app.js" "state.js" "data_loader.js" "view_3d.js" "view_2d.js" "view_mesh.js" "selection_tool.js" "joint_panel.js" "registration_panel.js")

for file in "${JS_FILES[@]}"; do
    if [ -f "js/$file" ]; then
        echo "  ✓ js/$file"
    else
        echo "  ❌ js/$file (缺失)"
    fi
done

echo ""

# 检查后端文件
echo "检查后端文件..."
if [ -f "backend/api.py" ]; then
    echo "  ✓ backend/api.py"
    LINES=$(wc -l < backend/api.py)
    echo "    行数: $LINES"
else
    echo "  ❌ backend/api.py (缺失)"
fi

if [ -f "backend/requirements.txt" ]; then
    echo "  ✓ backend/requirements.txt"
    PACKAGES=$(wc -l < backend/requirements.txt | tr -d ' ')
    echo "    依赖包数: $PACKAGES"
else
    echo "  ❌ backend/requirements.txt (缺失)"
fi

echo ""

# 检查文档文件
echo "检查文档文件..."
if [ -f "README.md" ]; then
    echo "  ✓ README.md"
    LINES=$(wc -l < README.md)
    echo "    行数: $LINES"
else
    echo "  ❌ README.md (缺失)"
fi

if [ -f "SYSTEM_DESIGN.md" ]; then
    echo "  ✓ SYSTEM_DESIGN.md"
    LINES=$(wc -l < SYSTEM_DESIGN.md)
    echo "    行数: $LINES"
else
    echo "  ❌ SYSTEM_DESIGN.md (缺失)"
fi

echo ""

# 检查启动脚本
echo "检查启动脚本..."
if [ -f "start_server.sh" ]; then
    echo "  ✓ start_server.sh"
    if [ -x "start_server.sh" ]; then
        echo "    ✓ 可执行权限已设置"
    else
        echo "    ⚠️ 可执行权限未设置"
        echo "    运行: chmod +x start_server.sh"
    fi
else
    echo "  ❌ start_server.sh (缺失)"
fi

echo ""
echo "========================================="
echo "验证完成！"
echo "========================================="
echo ""

# 统计
echo "项目统计:"
echo "  总文件数: $(find . -type f | wc -l)"
echo "  总目录数: $(find . -type d | wc -l)"
echo "  总代码行数: $(find . -name "*.js" -o -name "*.html" -o -name "*.css" -o -name "*.py" | xargs wc -l | tail -1 | awk '{print $1}')"

echo ""
echo "下一步："
echo "  1. 运行测试脚本: ./test_structure.sh"
echo "  2. 安装后端依赖: cd backend && pip3 install -r requirements.txt"
echo "  3. 启动服务器: ./start_server.sh"
echo "  4. 访问浏览器: http://localhost:8083"
echo ""
