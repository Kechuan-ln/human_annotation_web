#!/usr/bin/env python3
"""
Mocap CSV转JSON转换脚本

功能：
  - 读取mocap.csv
  - 拆分成单个frame JSON文件
  - 存储在mocap_json文件夹内
  - 支持断点续转（跳过已存在的文件）

使用：
  python3 convert_mocap_csv_to_json.py
"""

import csv
import json
from pathlib import Path
import sys
from datetime import datetime

# ============================================================================
# 配置
# ============================================================================

# 数据目录
DATA_DIR = Path('/Volumes/FastACIS/csl_11_5/csl-11.11/data2/cam19')
MOCAP_CSV_PATH = DATA_DIR / 'mocap.csv'
MOCAP_JSON_DIR = DATA_DIR / 'mocap_json'

# ============================================================================
# 主程序
# ============================================================================

def convert_mocap_csv_to_json():
    """转换mocap CSV为单个frame JSON文件"""

    print("=" * 70)
    print("Mocap CSV转JSON转换脚本")
    print("=" * 70)
    print()

    # 验证输入文件
    if not MOCAP_CSV_PATH.exists():
        print(f"❌ 错误：mocap.csv不存在")
        print(f"   路径：{MOCAP_CSV_PATH}")
        sys.exit(1)

    # 创建输出目录
    MOCAP_JSON_DIR.mkdir(parents=True, exist_ok=True)
    print(f"✓ 输出目录：{MOCAP_JSON_DIR}")

    # 获取CSV文件信息
    csv_size_mb = MOCAP_CSV_PATH.stat().st_size / (1024 * 1024)
    print(f"✓ 输入文件：{MOCAP_CSV_PATH.name} ({csv_size_mb:.1f} MB)")
    print()

    # 统计已存在的JSON文件
    existing_json = list(MOCAP_JSON_DIR.glob('frame_*.json'))
    print(f"📊 已存在的JSON文件：{len(existing_json)} 个")

    frame_count = 0
    skipped_count = 0
    error_count = 0
    last_frame_idx = None

    try:
        with open(MOCAP_CSV_PATH, 'r', encoding='utf-8') as f:
            reader = csv.reader(f)

            # 跳过前8行（元数据和列头）
            print()
            print("🔄 读取CSV数据...")
            print("   跳过元数据行（0-7）...", end='', flush=True)
            for _ in range(8):
                next(reader)
            print(" ✓")
            print()

            start_time = datetime.now()

            # 逐行读取数据
            for row_idx, row in enumerate(reader):
                try:
                    if len(row) < 2:
                        continue

                    # 解析frame索引和时间
                    frame_idx = int(row[0])
                    time_val = float(row[1])
                    last_frame_idx = frame_idx

                    # 检查是否已存在
                    json_path = MOCAP_JSON_DIR / f'frame_{frame_idx:05d}.json'
                    if json_path.exists():
                        skipped_count += 1
                        if (row_idx + 1) % 5000 == 0:
                            print(f"   进度：{row_idx + 1} 行处理中... (已跳过：{skipped_count})", end='\r', flush=True)
                        continue

                    # 解析marker坐标（跳过前2列：Frame, Time）
                    markers_3d = []
                    for j in range(2, len(row), 3):
                        if j + 2 < len(row):
                            x_str = row[j]
                            y_str = row[j + 1]
                            z_str = row[j + 2]

                            # 检查是否为空（marker未检测到）
                            if x_str and y_str and z_str:
                                try:
                                    x = float(x_str)
                                    y = float(y_str)
                                    z = float(z_str)
                                    markers_3d.append([x, y, z])
                                except ValueError:
                                    markers_3d.append(None)
                            else:
                                markers_3d.append(None)

                    # 创建JSON数据
                    frame_data = {
                        'frame_idx': frame_idx,
                        'time': time_val,
                        'markers_3d': markers_3d
                    }

                    # 保存JSON文件
                    with open(json_path, 'w', encoding='utf-8') as jf:
                        json.dump(frame_data, jf, separators=(',', ':'))

                    frame_count += 1

                    # 定期输出进度
                    if frame_count % 5000 == 0:
                        elapsed = (datetime.now() - start_time).total_seconds()
                        rate = frame_count / elapsed
                        remaining_rows = 53513 - row_idx  # 总帧数 - 已处理
                        remaining_time = remaining_rows / rate if rate > 0 else 0

                        print(f"   ✓ 已转换：{frame_count:6d} 帧 | "
                              f"已跳过：{skipped_count:6d} | "
                              f"速度：{rate:6.0f} 帧/秒 | "
                              f"预计剩余：{remaining_time/60:6.1f} 分钟", flush=True)

                except Exception as e:
                    error_count += 1
                    print(f"\n   ⚠️  行 {row_idx + 8}: 错误 - {e}")
                    continue

        elapsed_total = (datetime.now() - start_time).total_seconds()

    except Exception as e:
        print(f"\n❌ 严重错误：{e}")
        sys.exit(1)

    # 最终统计
    print()
    print("=" * 70)
    print("✓ 转换完成！")
    print("=" * 70)
    print(f"  新转换的JSON文件：{frame_count:,} 个")
    print(f"  已存在（跳过）：{skipped_count:,} 个")
    if error_count > 0:
        print(f"  转换失败：{error_count:,} 个")
    print(f"  总耗时：{elapsed_total/60:.1f} 分钟")
    if frame_count > 0:
        print(f"  平均速度：{frame_count / elapsed_total:.0f} 帧/秒")
    print()
    print(f"  输出位置：{MOCAP_JSON_DIR}")
    print(f"  总文件数：{len(list(MOCAP_JSON_DIR.glob('frame_*.json'))):,} 个")
    print()

    # 验证转换
    if last_frame_idx is not None:
        last_json_path = MOCAP_JSON_DIR / f'frame_{last_frame_idx:05d}.json'
        if last_json_path.exists():
            with open(last_json_path, 'r') as f:
                last_data = json.load(f)
            print("✓ 验证最后一帧：")
            print(f"  frame_idx: {last_data['frame_idx']}")
            print(f"  time: {last_data['time']:.4f}")
            print(f"  markers_3d 数量: {len(last_data['markers_3d'])}")
            print()

    print("🎉 准备就绪！可以按照以下步骤使用：")
    print()
    print("1. 修改后端 backend/data_loader.py:")
    print("   - 修改 __init__ 添加 image_frame_json_dir 参数")
    print("   - 修改 _read_frame_from_csv() 为 _read_frame_from_json()")
    print("   - 修改 get_data_loader() 的初始化参数")
    print()
    print("2. 重启后端服务器")
    print("3. 刷新浏览器测试")
    print()

if __name__ == '__main__':
    convert_mocap_csv_to_json()
