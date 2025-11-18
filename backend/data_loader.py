#!/usr/bin/env python3
"""
数据加载器模块

功能：
- 读取mocap CSV文件（OptiTrack导出格式）
- 加载相机标定参数（K矩阵、畸变系数、rvec、tvec）
- 计算marker的2D投影
- 提供高效的数据访问接口
"""

import csv
import json
import numpy as np
import cv2
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Dict, List, Tuple, Optional
import re


class MocapDataLoader:
    """Mocap数据加载器"""

    def __init__(self,
                 mocap_csv_path: str,
                 intrinsic_json_path: str,
                 extrinsic_mcal_path: str,
                 camera_name: str = 'cam19',
                 video_path: Optional[str] = None,
                 image_dir_path: Optional[str] = None,
                 mocap_json_dir_path: Optional[str] = None):
        """
        初始化数据加载器

        Args:
            mocap_csv_path: Mocap CSV文件路径
            intrinsic_json_path: 内参JSON文件路径
            extrinsic_mcal_path: 外参mcal文件路径
            camera_name: 相机名称（默认'cam19'）
            video_path: 视频文件路径（可选）
            image_dir_path: 图片序列目录路径（可选，如果video_path不可用则使用）
            mocap_json_dir_path: Mocap JSON帧目录路径（可选，O(1)快速访问）
        """
        self.mocap_csv_path = Path(mocap_csv_path)
        self.intrinsic_json_path = Path(intrinsic_json_path)
        self.extrinsic_mcal_path = Path(extrinsic_mcal_path)
        self.camera_name = camera_name
        self.video_path = Path(video_path) if video_path else None
        self.image_dir_path = Path(image_dir_path) if image_dir_path else None
        self.mocap_json_dir_path = Path(mocap_json_dir_path) if mocap_json_dir_path else None

        # 数据存储
        self.metadata = {}          # CSV元数据
        self.marker_names = []      # Marker名称列表
        self.num_markers = 0        # Marker数量
        self.num_frames = 0         # 总帧数
        self.frame_rate = 120.0     # 帧率

        # 相机参数
        self.K = None               # 内参矩阵（3x3）
        self.dist = None            # 畸变系数
        self.rvec = None            # 旋转向量（3x1）
        self.tvec = None            # 平移向量（3x1）

        # 视频/图片相关
        self.use_image_mode = False  # True表示使用图片模式，False表示视频模式
        self.video_cap = None       # OpenCV VideoCapture对象（仅video模式）
        self.image_sequence = []    # 图片文件列表，按帧号排序（仅image模式）
        self.video_fps = None       # 视频帧率
        self.video_total_frames = None  # 视频总帧数
        self.video_frame_cache = {}  # 视频帧图像缓存 {frame_idx: jpeg_bytes}
        self.video_frame_cache_max = 20  # 最多缓存20帧

        # 帧数据缓存（避免重复读取大文件）
        self.frames_cache = {}      # {frame_idx: marker_positions}

        print(f"初始化数据加载器...")
        print(f"  Mocap CSV: {self.mocap_csv_path}")
        print(f"  Intrinsic: {self.intrinsic_json_path}")
        print(f"  Extrinsic: {self.extrinsic_mcal_path}")
        print(f"  Camera: {self.camera_name}")
        if self.mocap_json_dir_path:
            print(f"  Mocap JSON Dir: {self.mocap_json_dir_path}")
        if self.video_path:
            print(f"  Video: {self.video_path}")
        if self.image_dir_path:
            print(f"  Image Dir: {self.image_dir_path}")

    def load_all(self):
        """加载所有数据"""
        print("\n开始加载数据...")
        self._load_mocap_metadata()
        self._load_camera_calibration()
        if self.video_path or self.image_dir_path:
            self._load_video_or_images()
        print("✓ 数据加载完成！")

    def _load_mocap_metadata(self):
        """读取mocap CSV的元数据和marker名称"""
        print("  读取mocap CSV元数据...")

        with open(self.mocap_csv_path, 'r') as f:
            reader = csv.reader(f)

            # Row 0: 元数据
            row0 = next(reader)
            for i in range(0, len(row0), 2):
                if i+1 < len(row0):
                    key = row0[i]
                    value = row0[i+1]
                    if key:
                        self.metadata[key] = value

            # Row 1: 空行
            next(reader)

            # Row 2: Type行（跳过）
            next(reader)

            # Row 3: Marker名称
            row3 = next(reader)
            # 跳过前2列（空和"Name"），然后每3列取第一个作为marker名
            for i in range(2, len(row3), 3):
                if i < len(row3):
                    self.marker_names.append(row3[i])

            self.num_markers = len(self.marker_names)

            # 跳过Row 4-6
            next(reader)  # Row 4: ID
            next(reader)  # Row 5: Parent
            next(reader)  # Row 6: Position
            next(reader)  # Row 7: 列头

            # 统计总帧数（读取所有数据行）
            self.num_frames = sum(1 for _ in reader)

        # 从元数据中获取帧率
        if 'Capture Frame Rate' in self.metadata:
            self.frame_rate = float(self.metadata['Capture Frame Rate'])

        print(f"    ✓ Markers: {self.num_markers}")
        print(f"    ✓ Frames: {self.num_frames}")
        print(f"    ✓ Frame Rate: {self.frame_rate} fps")

    def _load_camera_calibration(self):
        """加载相机标定参数"""
        print("  加载相机标定参数...")

        # 1. 加载内参
        with open(self.intrinsic_json_path, 'r') as f:
            intrinsic_data = json.load(f)

        if 'cameras' not in intrinsic_data or self.camera_name not in intrinsic_data['cameras']:
            raise ValueError(f"相机 {self.camera_name} 不在内参文件中")

        cam_data = intrinsic_data['cameras'][self.camera_name]
        self.K = np.array(cam_data['K'], dtype=np.float64).reshape(3, 3)
        self.dist = np.array(cam_data['dist'], dtype=np.float64).flatten()

        # 应用negative fx修正（cam19特有）
        if self.camera_name == 'cam19':
            self.K[0, 0] = -self.K[0, 0]
            print("    ✓ 应用了negative fx修正（cam19）")

        print(f"    ✓ K矩阵: fx={self.K[0,0]:.2f}, fy={self.K[1,1]:.2f}")
        print(f"    ✓ 畸变系数: {self.dist[:5]}")

        # 2. 加载外参（从multical mcal文件）
        self._load_extrinsic_from_mcal()

    def _load_extrinsic_from_mcal(self):
        """从OptiTrack .mcal文件加载外参（UTF-16LE编码的XML）"""
        print("  加载外参（从.mcal文件）...")

        # cam19对应CameraID=13
        camera_id_map = {
            'cam19': '13'
        }

        if self.camera_name not in camera_id_map:
            raise ValueError(f"未知相机: {self.camera_name}")

        target_camera_id = camera_id_map[self.camera_name]

        # 读取UTF-16LE编码的XML文件
        with open(self.extrinsic_mcal_path, 'r', encoding='utf-16-le') as f:
            content = f.read()
            root = ET.fromstring(content)

        # 查找目标CameraID
        for cam in root.findall('.//Camera'):
            props = cam.find('Properties')
            if props is not None and props.get('CameraID') == target_camera_id:
                ex = cam.find('Extrinsic')

                # 读取位置（米）并转换为mm
                T_cam = np.array([
                    float(ex.get('X')) * 1000,
                    float(ex.get('Y')) * 1000,
                    float(ex.get('Z')) * 1000
                ])

                # 读取旋转矩阵（3x3，按行存储）
                R_cam = np.array([
                    [float(ex.get(f'OrientMatrix{i}')) for i in range(3)],
                    [float(ex.get(f'OrientMatrix{i}')) for i in range(3, 6)],
                    [float(ex.get(f'OrientMatrix{i}')) for i in range(6, 9)]
                ])

                # 转换为world-to-camera（OpenCV格式）
                R_world2cam = R_cam.T
                t_world2cam = -R_world2cam @ T_cam

                # 转换为rvec和tvec
                self.rvec, _ = cv2.Rodrigues(R_world2cam)
                self.tvec = t_world2cam.reshape(3, 1)

                print(f"    ✓ CameraID: {target_camera_id}")
                print(f"    ✓ rvec: {self.rvec.flatten()}")
                print(f"    ✓ tvec: {self.tvec.flatten()}")
                return

        raise ValueError(f"相机 {self.camera_name} (CameraID={target_camera_id}) 不在外参文件中")

    def _load_video_or_images(self):
        """加载视频文件或图片序列（自动检测）"""
        # 优先尝试加载视频
        if self.video_path and self.video_path.exists():
            self._load_video_mode()
        # 否则尝试加载图片目录
        elif self.image_dir_path and self.image_dir_path.exists():
            self._load_image_mode()
        else:
            print(f"    ✗ 视频和图片都不可用")
            self.video_cap = None
            self.image_sequence = []

    def _load_video_mode(self):
        """加载视频文件模式"""
        print("  加载视频文件...")

        if not self.video_path.exists():
            print(f"    ✗ 视频文件不存在: {self.video_path}")
            self.video_cap = None
            return

        try:
            self.video_cap = cv2.VideoCapture(str(self.video_path))

            if not self.video_cap.isOpened():
                print(f"    ✗ 无法打开视频文件: {self.video_path}")
                self.video_cap = None
                return

            # 获取视频信息
            self.video_fps = self.video_cap.get(cv2.CAP_PROP_FPS)
            self.video_total_frames = int(self.video_cap.get(cv2.CAP_PROP_FRAME_COUNT))
            video_width = int(self.video_cap.get(cv2.CAP_PROP_FRAME_WIDTH))
            video_height = int(self.video_cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

            self.use_image_mode = False
            print(f"    ✓ 视频加载成功")
            print(f"      分辨率: {video_width}x{video_height}")
            print(f"      帧率: {self.video_fps} FPS")
            print(f"      总帧数: {self.video_total_frames}")

        except Exception as e:
            print(f"    ✗ 视频加载失败: {e}")
            self.video_cap = None

    def _load_image_mode(self):
        """加载图片序列模式"""
        print("  加载图片序列...")

        if not self.image_dir_path.exists():
            print(f"    ✗ 图片目录不存在: {self.image_dir_path}")
            self.image_sequence = []
            return

        try:
            # 查找所有图片文件（支持.png, .jpg, .jpeg）
            image_files = []
            for ext in ['*.png', '*.jpg', '*.jpeg', '*.PNG', '*.JPG', '*.JPEG']:
                image_files.extend(self.image_dir_path.glob(ext))

            if not image_files:
                print(f"    ✗ 图片目录中没有找到图片文件: {self.image_dir_path}")
                self.image_sequence = []
                return

            # 按文件名排序（支持 frame_00001.png 或 0001.png 等格式）
            def extract_frame_number(filepath):
                """从文件名中提取帧号"""
                match = re.search(r'(\d+)', filepath.stem)
                return int(match.group(1)) if match else 0

            image_files.sort(key=extract_frame_number)
            self.image_sequence = image_files

            # 读取第一张图片获取分辨率
            first_image = cv2.imread(str(image_files[0]))
            if first_image is not None:
                height, width = first_image.shape[:2]
            else:
                height, width = 0, 0

            # 设置帧率和总帧数
            self.video_fps = 120.0  # 默认帧率（来自mocap）
            self.video_total_frames = len(image_files)
            self.use_image_mode = True

            print(f"    ✓ 图片序列加载成功")
            print(f"      总图片数: {self.video_total_frames}")
            if height > 0 and width > 0:
                print(f"      分辨率: {width}x{height}")
            print(f"      帧率: {self.video_fps} FPS")

        except Exception as e:
            print(f"    ✗ 图片加载失败: {e}")
            self.image_sequence = []

    def get_frame_data(self, frame_idx: int) -> Dict:
        """
        获取指定帧的数据

        Args:
            frame_idx: 帧索引（0-based）

        Returns:
            包含markers_3d和markers_2d的字典
        """
        if frame_idx < 0 or frame_idx >= self.num_frames:
            raise ValueError(f"帧索引超出范围: {frame_idx} (总帧数: {self.num_frames})")

        # 检查缓存
        if frame_idx in self.frames_cache:
            return self.frames_cache[frame_idx]

        # 优先从JSON读取（快速O(1)访问）
        # 如果JSON不可用，回退到CSV读取
        if self.mocap_json_dir_path and self.mocap_json_dir_path.exists():
            markers_3d = self._read_frame_from_json(frame_idx)
        else:
            markers_3d = self._read_frame_from_csv(frame_idx)

        # 计算2D投影
        markers_2d = self._project_markers_to_2d(markers_3d)

        # 缓存结果
        frame_data = {
            'frame_idx': frame_idx,
            'time': frame_idx / self.frame_rate,
            'markers_3d': markers_3d,  # List of [x, y, z] or None
            'markers_2d': markers_2d   # List of [u, v] or None
        }

        self.frames_cache[frame_idx] = frame_data
        return frame_data

    def _read_frame_from_json(self, frame_idx: int) -> List[Optional[List[float]]]:
        """
        从JSON文件读取指定帧的marker 3D位置（O(1)快速访问）

        Args:
            frame_idx: 帧索引（0-based）

        Returns:
            List of [x, y, z] or None（如果marker未检测到）
        """
        try:
            # 构建JSON文件名（格式：frame_00000.json）
            json_path = self.mocap_json_dir_path / f'frame_{frame_idx:05d}.json'

            if not json_path.exists():
                # 文件不存在，回退到CSV读取
                return self._read_frame_from_csv(frame_idx)

            # 读取JSON文件
            with open(json_path, 'r') as f:
                frame_data = json.load(f)

            # 提取markers_3d数组
            markers_3d = frame_data.get('markers_3d', [])
            return markers_3d

        except Exception as e:
            print(f"警告: 读取JSON帧 {frame_idx} 失败: {e}，回退到CSV读取")
            return self._read_frame_from_csv(frame_idx)

    def _read_frame_from_csv(self, frame_idx: int) -> List[Optional[List[float]]]:
        """
        从CSV读取指定帧的marker 3D位置

        Returns:
            List of [x, y, z] or None（如果marker未检测到）
        """
        markers_3d = []

        with open(self.mocap_csv_path, 'r') as f:
            reader = csv.reader(f)

            # 跳过前8行（元数据和列头）
            for _ in range(8):
                next(reader)

            # 跳到目标帧
            for i, row in enumerate(reader):
                if i == frame_idx:
                    # 解析marker坐标（跳过前2列：Frame和Time）
                    for j in range(2, len(row), 3):
                        if j+2 < len(row):
                            x_str = row[j]
                            y_str = row[j+1]
                            z_str = row[j+2]

                            # 检查是否为空字符串（marker未检测到）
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
                    break

        return markers_3d

    def _project_markers_to_2d(self, markers_3d: List[Optional[List[float]]]) -> List[Optional[List[float]]]:
        """
        将3D markers投影到2D图像平面

        Args:
            markers_3d: List of [x, y, z] or None

        Returns:
            List of [u, v] or None
        """
        markers_2d = []

        # 收集所有有效的3D点
        valid_points_3d = []
        valid_indices = []

        for i, marker_3d in enumerate(markers_3d):
            if marker_3d is not None:
                valid_points_3d.append(marker_3d)
                valid_indices.append(i)

        if len(valid_points_3d) == 0:
            # 没有有效marker
            return [None] * len(markers_3d)

        # 转换为numpy数组
        points_3d = np.array(valid_points_3d, dtype=np.float32)

        # 使用cv2.projectPoints进行投影
        points_2d, _ = cv2.projectPoints(points_3d, self.rvec, self.tvec, self.K, self.dist)
        points_2d = points_2d.reshape(-1, 2)

        # 构建完整的markers_2d列表
        result = [None] * len(markers_3d)
        for i, idx in enumerate(valid_indices):
            result[idx] = points_2d[i].tolist()

        return result

    def get_video_frame(self, frame_idx: int) -> Optional[np.ndarray]:
        """
        获取指定帧的视频图像（支持视频模式和图片模式）

        Args:
            frame_idx: 帧索引（0-based）

        Returns:
            BGR格式的图像numpy数组，如果失败则返回None
        """
        if self.video_total_frames is None or frame_idx < 0 or frame_idx >= self.video_total_frames:
            if self.video_total_frames is not None:
                print(f"警告: 帧索引 {frame_idx} 超出范围 [0, {self.video_total_frames})")
            return None

        try:
            # 模式1：从视频文件读取
            if not self.use_image_mode and self.video_cap is not None:
                self.video_cap.set(cv2.CAP_PROP_POS_FRAMES, frame_idx)
                ret, frame = self.video_cap.read()
                if not ret or frame is None:
                    print(f"警告: 无法读取视频帧 {frame_idx}")
                    return None
                return frame

            # 模式2：从图片序列读取
            elif self.use_image_mode and self.image_sequence:
                if frame_idx >= len(self.image_sequence):
                    print(f"警告: 图片索引 {frame_idx} 超出范围 [0, {len(self.image_sequence)-1})")
                    return None
                image_path = self.image_sequence[frame_idx]
                frame = cv2.imread(str(image_path))
                if frame is None:
                    print(f"警告: 无法读取图片 {image_path}")
                    return None
                return frame

            else:
                return None

        except Exception as e:
            print(f"错误: 读取帧 {frame_idx} 失败: {e}")
            return None

    def get_video_frame_jpeg(self, frame_idx: int, quality: int = 50, scale: float = 0.5) -> Optional[bytes]:
        """
        获取指定帧的JPEG编码图像（带缓存）

        Args:
            frame_idx: 帧索引（0-based）
            quality: JPEG质量 (0-100)
            scale: 缩放比例 (0.5 = 50%分辨率)

        Returns:
            JPEG编码的字节数据，如果失败则返回None
        """
        # 检查缓存
        cache_key = f"{frame_idx}_{quality}_{scale}"
        if cache_key in self.video_frame_cache:
            return self.video_frame_cache[cache_key]

        # 读取帧
        frame = self.get_video_frame(frame_idx)
        if frame is None:
            return None

        try:
            # 缩放图像（减少数据量）
            if scale != 1.0:
                new_width = int(frame.shape[1] * scale)
                new_height = int(frame.shape[0] * scale)
                frame = cv2.resize(frame, (new_width, new_height), interpolation=cv2.INTER_AREA)

            # 编码为JPEG
            encode_param = [cv2.IMWRITE_JPEG_QUALITY, quality]
            ret, buffer = cv2.imencode('.jpg', frame, encode_param)

            if not ret:
                print(f"警告: 无法编码帧 {frame_idx}")
                return None

            jpeg_bytes = buffer.tobytes()

            # 添加到缓存
            self.video_frame_cache[cache_key] = jpeg_bytes

            # 限制缓存大小（LRU）
            if len(self.video_frame_cache) > self.video_frame_cache_max:
                # 删除最旧的条目
                oldest_key = next(iter(self.video_frame_cache))
                del self.video_frame_cache[oldest_key]

            return jpeg_bytes

        except Exception as e:
            print(f"错误: 编码视频帧 {frame_idx} 失败: {e}")
            return None

    def get_info(self) -> Dict:
        """获取数据集信息"""
        info = {
            'num_markers': self.num_markers,
            'num_frames': self.num_frames,
            'frame_rate': self.frame_rate,
            'marker_names': self.marker_names[:100],  # 只返回前100个名称（避免数据过大）
            'camera_name': self.camera_name,
            'K': self.K.tolist() if self.K is not None else None,
            'dist': self.dist.tolist() if self.dist is not None else None,
            'rvec': self.rvec.tolist() if self.rvec is not None else None,
            'tvec': self.tvec.tolist() if self.tvec is not None else None
        }

        # 添加视频/图片信息（如果有）
        if self.video_cap is not None or self.use_image_mode:
            info['has_video'] = True
            info['video_mode'] = 'image_sequence' if self.use_image_mode else 'video_file'
            info['video_fps'] = self.video_fps
            info['video_total_frames'] = self.video_total_frames
        else:
            info['has_video'] = False
            info['video_mode'] = None

        return info


# 全局数据加载器实例（单例模式）
_data_loader = None

def get_data_loader() -> MocapDataLoader:
    """获取全局数据加载器实例

    支持多种数据源：
    1. JSON帧模式 (individual frame_XXXXX.json) - 最快O(1)访问
    2. 视频模式 (AVI视频文件)
    3. 图片模式 (图片序列目录)

    优先级：JSON > 视频 > 图片
    """
    global _data_loader

    if _data_loader is None:
        # 使用配置路径初始化
        _data_loader = MocapDataLoader(
            mocap_csv_path='/Volumes/FastACIS/csl_11_5/csl-11.11/data2/cam19/mocap.csv',
            intrinsic_json_path='/Volumes/FastACIS/csl_11_5/csl-11.11/calibration/unified_intrinsic.json',
            extrinsic_mcal_path='/Volumes/FastACIS/csl_11_5/csl-11.11/calibration/primecolor.mcal',
            camera_name='cam19',
            mocap_json_dir_path='/Volumes/FastACIS/csl_11_5/csl-11.11/data2/cam19/mocap_json',  # O(1)快速访问
            video_path='/Volumes/FastACIS/csl_11_5/csl-11.11/data2/cam19/video.avi',
            image_dir_path='/Volumes/FastACIS/csl_11_5/csl-11.11/data2/cam19/frames'  # 如果video不存在则使用
        )
        _data_loader.load_all()

    return _data_loader


if __name__ == '__main__':
    # 测试代码
    print("=" * 60)
    print("测试数据加载器")
    print("=" * 60)

    loader = get_data_loader()

    print("\n数据集信息:")
    info = loader.get_info()
    print(f"  Markers: {info['num_markers']}")
    print(f"  Frames: {info['num_frames']}")
    print(f"  FPS: {info['frame_rate']}")

    print("\n测试读取Frame 100:")
    frame_data = loader.get_frame_data(100)
    print(f"  Frame index: {frame_data['frame_idx']}")
    print(f"  Time: {frame_data['time']:.3f}s")

    # 统计有效marker数量
    valid_3d = sum(1 for m in frame_data['markers_3d'] if m is not None)
    valid_2d = sum(1 for m in frame_data['markers_2d'] if m is not None)
    print(f"  Valid 3D markers: {valid_3d}/{info['num_markers']}")
    print(f"  Valid 2D markers: {valid_2d}/{info['num_markers']}")

    # 显示前5个有效marker
    print("\n前5个有效markers:")
    count = 0
    for i, (m3d, m2d) in enumerate(zip(frame_data['markers_3d'], frame_data['markers_2d'])):
        if m3d is not None and m2d is not None:
            print(f"    Marker {i}: 3D={m3d}, 2D={m2d}")
            count += 1
            if count >= 5:
                break

    print("\n✓ 测试完成！")
