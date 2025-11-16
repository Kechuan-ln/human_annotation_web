# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

This is a web-based motion capture (mocap) annotation and prosthesis alignment system. It provides interactive 3D/2D visualization and manual annotation tools for:

- **H36M Human Joint Annotation**: Classifying 120-140 mocap markers into 17 standard human joints
- **Prosthesis Registration**: Aligning 3D mesh models to mocap markers using PnP + ICP algorithms
- **Frame-to-frame Tracking**: Automatic prosthesis pose tracking across 1000+ frames

**Architecture**: Python/Flask backend (REST API) + JavaScript frontend (Canvas 2D + Three.js 3D rendering)

**Codebase Size**: ~8,300 lines (1,200 backend Python, 7,100 frontend JavaScript/HTML)

## Quick Start

### 1. Install Dependencies

```bash
cd backend
pip3 install -r requirements.txt
cd ..
```

**Requirements**:
- Python 3.10+
- Flask 2.3.0
- numpy, scipy, opencv-python
- (Frontend uses CDN-hosted Three.js)

### 2. Configure Data Paths

Edit [js/config.js](js/config.js) at the top of the file:

```javascript
const API_BASE_URL = 'http://localhost:8082';
const DATA_PATHS = {
    MOCAP_CSV: '/absolute/path/to/mocap.csv',
    INTRINSIC: '/path/to/intrinsic.json',
    EXTRINSIC: '/path/to/extrinsic.mcal',
    STL_MESH: 'assets/mesh/xiborgnu.STL',  // or absolute path
    VIDEO: '/optional/path/to/video.avi'
};
```

All paths must be absolute or accessible by the Python backend.

### 3. Start Server

```bash
./start_server.sh
```

This starts:
- Backend API: `http://localhost:8082`
- Frontend UI: `http://localhost:8083`

Open `http://localhost:8083` in your browser.

## Development Commands

### Running the Backend Only

```bash
cd backend
python3 api.py
# Or with custom STL/config:
export PROSTHESIS_STL_PATH="/path/to/mesh.STL"
export PROSTHESIS_STL_TO_MM=1000  # if STL is in meters
python3 api.py
```

### Running the Frontend Only

```bash
python3 -m http.server 8083
# Then open http://localhost:8083
```

(Requires backend running on 8082)

### Testing the Backend API

```bash
# Test if backend is running
curl http://localhost:8082/

# Load mocap metadata
curl http://localhost:8082/api/load_mocap

# Get frame 0 data
curl http://localhost:8082/api/get_frame?frame=0
```

### Checking Project Structure

```bash
./test_structure.sh
# Validates all required files and directories
```

## Architecture Overview

### Directory Structure

```
unified_annotation_tool/
├── backend/
│   ├── api.py                 # Flask REST API (960 lines)
│   ├── data_loader.py         # Mocap data loader (530 lines)
│   └── requirements.txt
│
├── js/                        # Frontend JavaScript modules
│   ├── app.js                 # Main application controller
│   ├── config.js              # Configuration (paths, joint setup, colors)
│   ├── state.js               # Global state management
│   ├── data_loader.js         # Frontend HTTP client
│   ├── view_3d.js             # 3D visualization (Three.js)
│   ├── view_2d.js             # 2D visualization (Canvas)
│   ├── view_mesh.js           # STL mesh rendering
│   ├── joint_manager.js       # Joint annotation logic
│   ├── prosthesis_manager.js  # Prosthesis alignment logic
│   ├── selection_tool.js      # Rectangle/point selection tools
│   ├── registration_panel.js  # PnP/ICP/tracking UI
│   ├── joint_panel.js         # Joint UI management
│   ├── joints.js              # H36M joint definitions
│   └── utils.js               # Utility functions
│
├── css/
│   └── style.css              # Styling
│
├── index.html                 # Main HTML file
├── start_server.sh            # Startup script
└── README.md                  # Complete technical documentation
```

### Data Flow

```
Mocap CSV + Video + Calibration + STL Mesh
              ↓
    Backend MocapDataLoader (data_loader.py)
              ↓
    Flask REST API (api.py)
    - /api/load_mocap          → Dataset metadata
    - /api/get_frame           → Frame markers (3D + 2D)
    - /api/get_frame_image     → Video frame (JPEG)
    - /api/compute_pnp         → PnP registration
    - /api/compute_icp         → ICP refinement
    - /api/global_registration → Frame-to-frame tracking
              ↓
    Frontend Views + State Management (JavaScript)
              ↓
    User Interaction → Joint Annotation → Prosthesis Alignment
              ↓
    Export JSON (single comprehensive file)
```

### Key Components

#### Backend

**[backend/data_loader.py](backend/data_loader.py)** (~530 lines)
- `MocapDataLoader` class: Loads and manages mocap data
  - CSV parsing (OptiTrack format)
  - Camera calibration (intrinsic K matrix, distortion; extrinsic R, T from XML)
  - 2D projection via `cv2.projectPoints`
  - Video frame loading and caching
  - STL mesh binary parsing

**[backend/api.py](backend/api.py)** (~960 lines)
- REST endpoints for all operations
- Core algorithms:
  - `solve_rigid_transform()`: Kabsch/Procrustes SVD-based PnP
  - `run_icp()`: Iterative Closest Point with dynamic thresholding
  - `global_registration()`: Frame-to-frame tracking (async background task)
- Job queue for long-running operations (threading + UUID-based tracking)

#### Frontend

**[js/app.js](js/app.js)** - Main application orchestrator
- Coordinates all modules (view3D, view2D, jointManager, prosthesisManager)
- Handles mode switching (joint annotation ↔ prosthesis alignment)
- Export logic

**[js/state.js](js/state.js)** - Global application state
- `jointAssignments`: {joint_id → [marker_indices]}
- `frameJointAssignments`: Per-frame overrides
- `prosthesisCorrespondences`: Marker-to-mesh correspondences
- Registration results (PnP, ICP, global tracking)

**[js/config.js](js/config.js)** - Configuration
- **Data paths**: Mocap CSV, intrinsic/extrinsic calibration, STL mesh, video
- **H36M joints**: 17 joint definitions with marker requirements
- **Skeleton topology**: Parent-child relationships for drawing
- **Colors**: 17 unique colors per joint
- **Algorithm parameters**: PnP/ICP thresholds, iteration limits

**[js/view_3d.js](js/view_3d.js)** - 3D visualization (Three.js)
- Point cloud rendering
- Interactive selection (mouse click, rectangle drag)
- Mesh visualization
- OrbitControls camera

**[js/view_2d.js](js/view_2d.js)** - 2D visualization (Canvas)
- Rendered frame background
- 2D marker projections
- Zoom (50%-500%) and pan
- Selection tools

**[js/joint_manager.js](js/joint_manager.js)** & **[js/prosthesis_manager.js](js/prosthesis_manager.js)**
- Manage annotations and communicate with backend

## Common Development Tasks

### Adding a New Joint

1. Add entry to `JOINT_CONFIG` in [js/config.js](js/config.js):
```javascript
{id: 17, name: 'NewJoint', required_markers: 2, auto_generated: false}
```

2. Add skeleton connection in `SKELETON_CONNECTIONS`:
```javascript
[parent_id, 17]
```

3. Add color in `JOINT_COLORS`:
```javascript
17: '#HEXCOLOR'
```

### Modifying PnP/ICP Thresholds

Edit [js/config.js](js/config.js):
```javascript
const REGISTRATION_CONFIG = {
    ICP: {
        MAX_ITERATIONS: 50,
        INLIER_THRESHOLD: 20.0,  // mm
        MIN_INLIERS: 3
    }
};
```

Backend defaults in [backend/api.py](backend/api.py):
```python
ICP_THRESHOLD = 20.0  # mm
ICP_MAX_ITER = 50
```

### Debugging Frame Data

In browser console:
```javascript
// Check frame 0 markers
fetch('http://localhost:8082/api/get_frame?frame=0')
  .then(r => r.json())
  .then(d => console.log(d))

// Check if data loaded
app.dataLoader.getInfo()  // Dataset metadata
app.state.jointAssignments  // Current joint assignments
```

### Adding Custom Calibration

Modify [backend/data_loader.py](backend/data_loader.py) in `_load_camera_calibration()`:
- Supports JSON intrinsic (K, distortion coefficients)
- Supports XML extrinsic (UTF-16LE encoded .mcal files)
- Custom parser can be added for other formats

### Understanding Export Format

The export generates a single JSON file (`full_annotation_export_*.json`) containing:
- `joint_assignments`: Global Joint→Marker mappings
- `joint_centers`: 3D coordinates of joint centroids (world frame, mm)
- `prosthesis.correspondences`: Marked marker↔mesh point pairs
- `prosthesis.global_result.transforms`: [1000 frames] × {frame_idx, R, t, RMSE, num_inliers}
- `dataset_info`: Metadata (frame rate, marker count, etc.)

See README.md sections "数据格式详解" and "3. 输出数据格式" for complete structure.

## Configuration Reference

### Environment Variables

```bash
# Custom STL mesh path
export PROSTHESIS_STL_PATH="/path/to/custom.STL"

# STL unit conversion (if mesh is in meters, use 1000)
export PROSTHESIS_STL_TO_MM=1.0
```

### Key Parameters

| Parameter | File | Default | Purpose |
|-----------|------|---------|---------|
| `API_BASE_URL` | js/config.js | `http://localhost:8082` | Backend endpoint |
| `MOCAP_CSV` | js/config.js | *(required)* | Mocap data source |
| `INLIER_THRESHOLD` | backend/api.py | `20.0 mm` | ICP distance threshold |
| `ICP_MAX_ITER` | backend/api.py | `50` | ICP iteration limit |
| `GLOBAL_TRACK_MAX_ITER` | backend/api.py | `10` | Per-frame ICP iterations |

## Performance Characteristics

| Operation | Time | Notes |
|-----------|------|-------|
| Load mocap CSV (1000 frames) | 2-3s | One-time initialization |
| Render single frame (3D + 2D) | 16ms | 60 FPS typical |
| PnP registration | 3ms | 3+ correspondences |
| ICP optimization (1 frame) | 10-50ms | Up to 50 iterations |
| Global tracking (1000 frames) | 100-200s | ~10 FPS processing speed |
| 2D zoom/pan | <1ms | GPU-accelerated Canvas |

**Memory**: ~100-150MB for 1000-frame datasets

## Troubleshooting

### Page won't load

**Check**:
1. Backend running: `curl http://localhost:8082/`
2. Data paths in [js/config.js](js/config.js) are correct and absolute
3. Browser console (F12) for error messages

### No markers visible

**Check**:
1. `fetch('http://localhost:8082/api/load_mocap')` returns data
2. `markers_3d` array is not empty
3. Coordinates are in expected range (±1000mm typical)

### PnP fails with "mesh_point_3d not near mesh"

**Solution**:
- Check STL unit: set `export PROSTHESIS_STL_TO_MM=1000` if mesh is in meters
- Verify correspondence points are on the mesh surface
- Debug: `curl http://localhost:8082/api/debug/mesh_info` to see mesh bounds

### ICP not converging

**Solutions**:
1. Verify PnP RMSE < 10mm (good initialization)
2. Check that ≥3 prosthesis markers are visible in frame
3. Ensure marker distribution is uniform (not clustered)

## Key Files to Understand First

1. [js/config.js](js/config.js) - Start here to understand data paths and joint setup
2. [backend/data_loader.py](backend/data_loader.py) - Understand mocap data flow
3. [backend/api.py](backend/api.py) - REST endpoints and algorithms
4. [js/app.js](js/app.js) - Frontend coordination logic
5. [README.md](README.md) - Complete technical details (in Chinese)

## Testing Your Changes

### Validate project structure
```bash
./test_structure.sh
```

### Test API endpoints
```bash
# All these should return JSON with status: "ok"
curl http://localhost:8082/api/load_mocap
curl http://localhost:8082/api/get_frame?frame=0
```

### Check frontend modules load
Open browser console and verify:
```javascript
typeof App  // Should be 'function'
typeof getDataLoader  // Should be 'function'
JOINT_CONFIG.length  // Should be 17
```

## Important Notes

- **Data Unit**: All mocap markers and calculations use **millimeters (mm)**
- **World Coordinate System**: X=left/right, Y=up/down, Z=front/back
- **Single Export File**: Annotation export is **one** JSON file, not multiple files
- **Async Operations**: Global tracking runs in background with job ID polling
- **Binary STL**: Mesh is read as binary (little-endian); ensure file is accessible to Python backend

---

**Last Updated**: 2025-11-16
**Maintainer**: Claude Code
**Status**: Production-ready annotation tool
