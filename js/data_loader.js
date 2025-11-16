/**
 * 前端数据加载器
 *
 * 功能：
 * - 从后端API加载mocap数据
 * - 缓存帧数据
 * - 管理加载状态
 */

class DataLoader {
    constructor() {
        // 数据集信息
        this.mocapInfo = null;

        // 帧数据缓存 {frameIdx: frameData}
        this.frameCache = new Map();

        // 当前帧
        this.currentFrameIdx = 0;

        // 当前帧窗口（含起止索引，均为绝对帧号，含端点）
        this.frameRangeStart = 0;
        this.frameRangeEnd = null; // 在加载完数据集信息后设置为 num_frames - 1

        // 加载状态
        this.isLoading = false;
        this.loadError = null;

        // API配置
        this.apiBaseUrl = API_CONFIG.BASE_URL;

        // 回调函数
        this.onLoadingChange = null;  // (isLoading) => {}
        this.onError = null;          // (error) => {}
        this.onDataLoaded = null;     // () => {}
        this.onFrameLoaded = null;    // (frameIdx, frameData) => {}
    }

    /**
     * 初始化：加载数据集信息
     */
    async initialize() {
        console.log('DataLoader: 初始化...');

        try {
            this.setLoading(true);

            // 加载数据集信息
            await this.loadMocapInfo();

            console.log(`DataLoader: 初始化完成 - ${this.mocapInfo.num_markers} markers, ${this.mocapInfo.num_frames} frames`);

            if (this.onDataLoaded) {
                this.onDataLoaded();
            }

            this.setLoading(false);
            return true;

        } catch (error) {
            console.error('DataLoader: 初始化失败', error);
            this.setError(error.message);
            this.setLoading(false);
            return false;
        }
    }

    /**
     * 加载数据集信息
     */
    async loadMocapInfo() {
        const url = `${this.apiBaseUrl}${API_CONFIG.ENDPOINTS.LOAD_MOCAP}`;
        console.log(`DataLoader: 加载数据集信息 - ${url}`);

        const response = await fetch(url);

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }

        const result = await response.json();

        if (result.status !== 'ok') {
            throw new Error(result.message || '加载失败');
        }

        this.mocapInfo = result.data;

        // 默认帧范围覆盖全部数据
        if (this.mocapInfo && typeof this.mocapInfo.num_frames === 'number') {
            this.frameRangeStart = 0;
            this.frameRangeEnd = Math.max(0, this.mocapInfo.num_frames - 1);
        }

        console.log('DataLoader: 数据集信息已加载', {
            markers: this.mocapInfo.num_markers,
            frames: this.mocapInfo.num_frames,
            fps: this.mocapInfo.frame_rate
        });

        return this.mocapInfo;
    }

    /**
     * 加载指定帧的数据
     * @param {number} frameIdx - 帧索引（0-based）
     * @param {boolean} forceReload - 是否强制重新加载（忽略缓存）
     */
    async loadFrame(frameIdx, forceReload = false) {
        // 验证帧索引
        if (frameIdx < 0 || frameIdx >= this.mocapInfo.num_frames) {
            throw new Error(`帧索引超出范围: ${frameIdx} (总帧数: ${this.mocapInfo.num_frames})`);
        }

        // 检查缓存
        if (!forceReload && this.frameCache.has(frameIdx)) {
            console.log(`DataLoader: 使用缓存 - Frame ${frameIdx}`);
            const cachedData = this.frameCache.get(frameIdx);
            this.currentFrameIdx = frameIdx;

            if (this.onFrameLoaded) {
                this.onFrameLoaded(frameIdx, cachedData);
            }

            return cachedData;
        }

        // 从API加载
        const url = `${this.apiBaseUrl}${API_CONFIG.ENDPOINTS.GET_FRAME}?frame=${frameIdx}`;
        console.log(`DataLoader: 加载 Frame ${frameIdx} - ${url}`);

        try {
            const response = await fetch(url);

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }

            const result = await response.json();

            if (result.status !== 'ok') {
                throw new Error(result.message || '加载失败');
            }

            const frameData = result.data;

            // 存入缓存
            this.frameCache.set(frameIdx, frameData);
            this.currentFrameIdx = frameIdx;

            // 统计有效markers
            const validMarkers3D = frameData.markers_3d.filter(m => m !== null).length;
            const validMarkers2D = frameData.markers_2d.filter(m => m !== null).length;

            console.log(`DataLoader: Frame ${frameIdx} 加载完成 - 有效3D: ${validMarkers3D}, 有效2D: ${validMarkers2D}`);

            if (this.onFrameLoaded) {
                this.onFrameLoaded(frameIdx, frameData);
            }

            return frameData;

        } catch (error) {
            console.error(`DataLoader: 加载 Frame ${frameIdx} 失败`, error);
            throw error;
        }
    }

    /**
     * 获取缓存的帧数据（不触发加载）
     */
    getFrameData(frameIdx) {
        return this.frameCache.get(frameIdx) || null;
    }

    /**
     * 获取当前帧数据
     */
    getCurrentFrameData() {
        return this.getFrameData(this.currentFrameIdx);
    }

    /**
     * 预加载多帧（用于优化性能）
     * @param {number[]} frameIndices - 要预加载的帧索引数组
     */
    async preloadFrames(frameIndices) {
        console.log(`DataLoader: 预加载 ${frameIndices.length} 帧...`);

        const promises = frameIndices.map(idx => {
            if (!this.frameCache.has(idx)) {
                return this.loadFrame(idx);
            }
            return Promise.resolve();
        });

        await Promise.all(promises);
        console.log(`DataLoader: 预加载完成`);
    }

    /**
     * 清除缓存
     */
    clearCache() {
        this.frameCache.clear();
        console.log('DataLoader: 缓存已清除');
    }

    /**
     * 设置帧范围（包含起止，单位：绝对帧号）
     * @param {number} startFrame
     * @param {number} endFrame
     * @returns {{start:number,end:number,changed:boolean}}
     */
    setFrameRange(startFrame, endFrame) {
        if (!this.mocapInfo) {
            throw new Error('DataLoader: 尚未加载数据集信息，无法设置帧范围');
        }

        const totalFrames = this.mocapInfo.num_frames;
        if (totalFrames === 0) {
            this.frameRangeStart = 0;
            this.frameRangeEnd = 0;
            return { start: 0, end: 0, changed: false };
        }

        const parsedStart = Number.isFinite(startFrame) ? Math.floor(startFrame) : 0;
        const parsedEnd = Number.isFinite(endFrame) ? Math.floor(endFrame) : totalFrames - 1;

        const clampedStart = Math.min(Math.max(parsedStart, 0), totalFrames - 1);
        const clampedEnd = Math.min(Math.max(parsedEnd, clampedStart), totalFrames - 1);

        const changed = clampedStart !== this.frameRangeStart || clampedEnd !== this.frameRangeEnd;

        this.frameRangeStart = clampedStart;
        this.frameRangeEnd = clampedEnd;

        if (changed) {
            this.clearCache();
        }

        this.currentFrameIdx = clampedStart;
        return { start: clampedStart, end: clampedEnd, changed };
    }

    /**
     * 获取当前帧范围
     * @returns {{start:number,end:number,length:number}}
     */
    getFrameRange() {
        if (this.frameRangeEnd === null) {
            return { start: 0, end: 0, length: 0 };
        }
        const length = this.frameRangeEnd >= this.frameRangeStart
            ? (this.frameRangeEnd - this.frameRangeStart + 1)
            : 0;
        return {
            start: this.frameRangeStart,
            end: this.frameRangeEnd,
            length
        };
    }

    /**
     * 获取可见帧数量（当前帧窗口长度）
     */
    getVisibleFrameCount() {
        const range = this.getFrameRange();
        return range.length;
    }

    /**
     * 获取缓存统计
     */
    getCacheStats() {
        return {
            cachedFrames: this.frameCache.size,
            cacheSize: this.frameCache.size,
            hitRate: 0  // TODO: 实现缓存命中率统计
        };
    }

    /**
     * 设置加载状态
     */
    setLoading(isLoading) {
        this.isLoading = isLoading;
        if (this.onLoadingChange) {
            this.onLoadingChange(isLoading);
        }
    }

    /**
     * 设置错误
     */
    setError(error) {
        this.loadError = error;
        if (this.onError) {
            this.onError(error);
        }
    }

    /**
     * 获取数据集信息
     */
    getInfo() {
        return this.mocapInfo;
    }

    /**
     * 获取相机参数
     */
    getCameraParameters() {
        if (!this.mocapInfo) return null;
        return {
            K: this.mocapInfo.K || null,
            dist: this.mocapInfo.dist || null,
            rvec: this.mocapInfo.rvec || null,
            tvec: this.mocapInfo.tvec || null
        };
    }

    /**
     * 是否已初始化
     */
    isInitialized() {
        return this.mocapInfo !== null;
    }
}

// 全局数据加载器实例
let globalDataLoader = null;

/**
 * 获取全局数据加载器实例（单例）
 */
function getDataLoader() {
    if (!globalDataLoader) {
        globalDataLoader = new DataLoader();
    }
    return globalDataLoader;
}

/**
 * 初始化数据加载器并显示加载界面
 */
async function initializeDataLoader() {
    const loader = getDataLoader();

    // 显示加载界面
    showLoadingOverlay('正在加载数据...', '初始化中');

    try {
        // 设置回调
        loader.onLoadingChange = (isLoading) => {
            if (isLoading) {
                updateLoadingStatus('加载中...');
            }
        };

        loader.onError = (error) => {
            hideLoadingOverlay();
            showError(`加载数据失败: ${error}`);
        };

        loader.onDataLoaded = () => {
            const info = loader.getInfo();
            updateLoadingStatus(`数据加载完成 - ${info.num_markers} markers, ${info.num_frames} frames`);
        };

        // 初始化
        const success = await loader.initialize();

        if (success) {
            // 加载第一帧
            updateLoadingStatus('加载第一帧...');
            await loader.loadFrame(0);

            hideLoadingOverlay();
            console.log('✓ 数据加载完成');
            return true;
        } else {
            hideLoadingOverlay();
            return false;
        }

    } catch (error) {
        console.error('初始化失败:', error);
        hideLoadingOverlay();
        showError(`初始化失败: ${error.message}`);
        return false;
    }
}

// ============================================================
// 加载界面辅助函数
// ============================================================

/**
 * 显示加载界面
 */
function showLoadingOverlay(message = '加载中...', details = '') {
    const overlay = document.getElementById('loading-overlay');
    if (overlay) {
        overlay.style.display = 'flex';

        const messageEl = overlay.querySelector('.loading-message');
        if (messageEl) {
            messageEl.textContent = message;
        }

        const detailsEl = overlay.querySelector('.loading-details');
        if (detailsEl) {
            detailsEl.textContent = details;
        }
    }
}

/**
 * 隐藏加载界面
 */
function hideLoadingOverlay() {
    const overlay = document.getElementById('loading-overlay');
    if (overlay) {
        overlay.style.display = 'none';
    }
}

/**
 * 更新加载状态文本
 */
function updateLoadingStatus(details) {
    const overlay = document.getElementById('loading-overlay');
    if (overlay) {
        const detailsEl = overlay.querySelector('.loading-details');
        if (detailsEl) {
            detailsEl.textContent = details;
        }
    }
}
