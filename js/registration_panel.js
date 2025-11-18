/**
 * registration_panel.js - 假肢配准面板
 *
 * 功能：
 * - 展示当前已建立的对应点
 * - 提供清除/删除操作
 * - 管理PnP按钮状态并触发后端API
 */

class RegistrationPanel {
    constructor() {
        this.prosthesisManager = null;
        this.app = null;
        this.correspondenceListEl = null;
        this.corrCountEl = null;
        this.clearAllBtn = null;
        this.deleteLastBtn = null;
        this.computePnPBtn = null;
        this.computeICPBtn = null;
        this.computeGlobalBtn = null;
        this.pnpStatusEl = null;
        this.icpStatusEl = null;
        this.globalProgressTextEl = null;
        this.globalProgressFillEl = null;
        this.globalAvgRmseEl = null;
        this.startFrameInput = null;
        this.endFrameInput = null;
        this.latestPnPResult = null;
        this.latestICPResult = null;
        this.latestGlobalResult = null;
        this.globalJobId = null;
        this.globalPollTimer = null;
        this.minPnP = (REGISTRATION_CONFIG && REGISTRATION_CONFIG.PNP && REGISTRATION_CONFIG.PNP.MIN_CORRESPONDENCES)
            ? REGISTRATION_CONFIG.PNP.MIN_CORRESPONDENCES
            : 3;
    }

    initialize(prosthesisManager) {
        this.prosthesisManager = prosthesisManager || null;
        this.app = window.__annotationApp || null;
        this.correspondenceListEl = document.getElementById('corr-list');
        this.corrCountEl = document.getElementById('corr-count');
        this.clearAllBtn = document.getElementById('btn-clear-correspondences');
        this.deleteLastBtn = document.getElementById('btn-delete-last-corr');
        this.computePnPBtn = document.getElementById('btn-compute-pnp');
        this.computeICPBtn = document.getElementById('btn-compute-icp');
        this.computeGlobalBtn = document.getElementById('btn-global-registration');
        this.pnpStatusEl = document.getElementById('pnp-status');
        this.icpStatusEl = document.getElementById('icp-status');
        this.globalProgressTextEl = document.getElementById('global-progress-text');
        this.globalProgressFillEl = document.getElementById('global-progress-fill');
        this.globalAvgRmseEl = document.getElementById('global-avg-rmse');
        this.startFrameInput = document.getElementById('input-global-start-frame');
        this.endFrameInput = document.getElementById('input-global-end-frame');

        this._bindEvents();
        this.refresh();

        console.log('RegistrationPanel: 初始化完成');
        return true;
    }

    setProsthesisManager(manager) {
        this.prosthesisManager = manager;
        this.refresh();
    }

    refresh() {
        this._renderCorrespondenceList();
        this._updateCounts();
        this._updateButtonsState();
    }

    _bindEvents() {
        if (this.clearAllBtn) {
            this.clearAllBtn.addEventListener('click', () => this._handleClearAll());
        }
        if (this.deleteLastBtn) {
            this.deleteLastBtn.addEventListener('click', () => this._handleDeleteLast());
        }
        const debugBtn = document.getElementById('btn-debug-validate-correspondences');
        if (debugBtn) {
            debugBtn.addEventListener('click', () => this._handleDebugValidate());
        }
        if (this.computePnPBtn) {
            this.computePnPBtn.addEventListener('click', () => this._handleComputePnP());
        }
        if (this.computeICPBtn) {
            this.computeICPBtn.addEventListener('click', () => this._handleComputeICP());
        }
        if (this.computeGlobalBtn) {
            this.computeGlobalBtn.addEventListener('click', () => this._handleGlobalRegistration());
        }
    }

    _getCorrespondences() {
        if (!this.prosthesisManager) return [];
        return Array.isArray(this.prosthesisManager.correspondences)
            ? this.prosthesisManager.correspondences
            : [];
    }

    async _handleDebugValidate() {
        const statusEl = document.getElementById('debug-validate-status');
        const correspondences = this._getCorrespondences();
        if (!Array.isArray(correspondences) || correspondences.length === 0) {
            if (statusEl) statusEl.textContent = '无对应点可检测';
            return;
        }
        // 仅提取 mm 坐标
        const points = [];
        const indexMap = [];
        correspondences.forEach((c, i) => {
            if (Array.isArray(c.mesh_point_3d) && c.mesh_point_3d.length === 3) {
                points.push(c.mesh_point_3d);
                indexMap.push({ i, marker_idx: c.marker_idx });
            }
        });
        if (points.length === 0) {
            if (statusEl) statusEl.textContent = '无有效的 mesh_point_3d(mm)';
            return;
        }
        try {
            if (statusEl) statusEl.textContent = '⏳ 正在自检...';
            const resp = await fetch(`${API_CONFIG.BASE_URL}/api/debug/check_mesh_point`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ points })
            });
            const result = await resp.json();
            if (!resp.ok || result.status !== 'ok') {
                const msg = result && result.message ? result.message : resp.statusText;
                if (statusEl) statusEl.textContent = `⚠️ 自检失败: ${msg}`;
                return;
            }
            const data = Array.isArray(result.data) ? result.data : [];
            // 统计
            let maxDist = -Infinity;
            let minDist = Infinity;
            let bad = 0;
            const details = [];
            data.forEach((d, k) => {
                if (!d || typeof d.nearest_distance_mm !== 'number') return;
                const dist = d.nearest_distance_mm;
                maxDist = Math.max(maxDist, dist);
                minDist = Math.min(minDist, dist);
                const entry = {
                    idx: indexMap[k] ? indexMap[k].i : k,
                    marker_idx: indexMap[k] ? indexMap[k].marker_idx : null,
                    dist: dist,
                    inside_bbox: !!d.inside_mesh_bbox
                };
                details.push(entry);
                if (!Number.isFinite(dist) || dist > 50.0) bad += 1;
            });
            // 取最差的前三个用于提示
            details.sort((a, b) => (b.dist || 0) - (a.dist || 0));
            const worst = details.slice(0, Math.min(3, details.length));
            const worstStr = worst.map(w => `#${w.idx} (marker ${w.marker_idx}) dist=${(w.dist||0).toFixed(1)}mm`).join('; ');
            const summary = `✅ 自检完成: 总数 ${points.length}, 异常 ${bad}, min=${isFinite(minDist)?minDist.toFixed(1):'-'}mm, max=${isFinite(maxDist)?maxDist.toFixed(1):'-'}mm${worstStr? ' | 最差: '+worstStr: ''}`;
            if (statusEl) statusEl.textContent = summary;
            console.log('DebugValidate details', details);
        } catch (err) {
            console.error('自检异常', err);
            if (statusEl) statusEl.textContent = `⚠️ 自检异常: ${err.message}`;
        }
    }

    _renderCorrespondenceList() {
        if (!this.correspondenceListEl) return;
        const correspondences = this._getCorrespondences();
        this.correspondenceListEl.innerHTML = '';

        if (correspondences.length === 0) {
            const emptyMsg = document.createElement('div');
            emptyMsg.className = 'corr-empty';
            emptyMsg.textContent = '暂无对应点';
            this.correspondenceListEl.appendChild(emptyMsg);
            return;
        }

        correspondences.forEach((corr, index) => {
            const item = document.createElement('div');
            item.className = 'corr-item';

            const title = document.createElement('div');
            title.className = 'corr-item-title';
            title.textContent = `#${index + 1}  Marker ${corr.marker_idx}`;

            const detail = document.createElement('div');
            detail.className = 'corr-item-detail';
            const distance = (corr.distance !== undefined && corr.distance !== null)
                ? `${corr.distance.toFixed(2)}mm`
                : '-';

            detail.textContent = `Mesh Vertex ${corr.mesh_vertex_idx} | 偏差 ${distance}`;

            item.appendChild(title);
            item.appendChild(detail);
            this.correspondenceListEl.appendChild(item);
        });
    }

    _updateCounts() {
        if (!this.corrCountEl) return;
        this.corrCountEl.textContent = this._getCorrespondences().length;
    }

    _updateButtonsState() {
        const count = this._getCorrespondences().length;
        const hasCorr = count > 0;
        const enoughForPnP = count >= this.minPnP;

        if (this.clearAllBtn) {
            this.clearAllBtn.disabled = !hasCorr;
        }
        if (this.deleteLastBtn) {
            this.deleteLastBtn.disabled = !hasCorr;
        }
        if (this.computePnPBtn) {
            this.computePnPBtn.disabled = !enoughForPnP;
        }
        if (this.computeICPBtn) {
            this.computeICPBtn.disabled = !this.latestPnPResult;
        }
        if (this.computeGlobalBtn) {
            this.computeGlobalBtn.disabled = !this.latestICPResult && !this.latestPnPResult;
        }

        if (this.pnpStatusEl && !enoughForPnP) {
            this.pnpStatusEl.textContent = `⏳ 需要至少 ${this.minPnP} 个对应点`;
        }
    }

    _handleClearAll() {
        if (!this.prosthesisManager) return;
        if (this._getCorrespondences().length === 0) return;

        const confirmed = window.confirm('确定要清除所有对应点吗？');
        if (!confirmed) return;

        this.prosthesisManager.clearAllCorrespondences();
    }

    _handleDeleteLast() {
        if (!this.prosthesisManager) return;
        this.prosthesisManager.removeLastCorrespondence();
    }

    async _handleComputePnP() {
        if (!this.prosthesisManager) return;
        const allCorrespondences = this._getCorrespondences();
        if (allCorrespondences.length < this.minPnP) return;

        if (this.pnpStatusEl) {
            this.pnpStatusEl.textContent = '⏳ 计算中...';
        }
        if (this.computePnPBtn) {
            this.computePnPBtn.disabled = true;
        }

        try {
            // [新增] 临时过滤：只使用当前frame中有效的对应点
            const markers3D = this.prosthesisManager.currentMarkers3D || [];
            const validCorrespondences = allCorrespondences.filter(corr => {
                const markerIdx = corr.marker_idx !== undefined ? corr.marker_idx : corr.marker_index;
                const marker3d = markers3D[markerIdx];
                return marker3d !== null && marker3d !== undefined;
            });

            // [新增] 检查有效对应点数量
            if (validCorrespondences.length < this.minPnP) {
                const status = this.app && this.app.currentFrameCorrespondenceStatus
                    ? this.app.currentFrameCorrespondenceStatus
                    : { validCount: validCorrespondences.length, totalCount: allCorrespondences.length };

                const errorMsg =
                    `❌ 对应点不足！\n\n` +
                    `当前frame有效对应点: ${validCorrespondences.length}/${this.minPnP} (需要≥${this.minPnP}个)\n` +
                    `总对应点: ${status.totalCount}, 被遮挡: ${status.totalCount - validCorrespondences.length}\n\n` +
                    `解决方案:\n` +
                    `1. 选择markers更清晰可见的frame\n` +
                    `2. 或添加新的对应点\n` +
                    `3. 移除被遮挡对应点（可选）`;

                if (this.pnpStatusEl) {
                    this.pnpStatusEl.textContent = '⚠️ 对应点不足（遮挡）';
                }
                alert(errorMsg);
                this._updateButtonsState();
                return;
            }

            // [新增] 刷新marker坐标：使用当前frame的marker 3D坐标，而不是存储的旧坐标
            // 这样即使marker在不同frame中位置不同，也能使用最新坐标进行配准
            const refreshedCorrespondences = validCorrespondences.map(corr => {
                const markerIdx = corr.marker_idx !== undefined ? corr.marker_idx : corr.marker_index;
                const currentMarker3D = markers3D[markerIdx];  // 获取当前frame的marker坐标

                return {
                    marker_idx: markerIdx,
                    marker_index: markerIdx,
                    marker_3d: currentMarker3D,  // ✓ 使用当前frame的坐标（而非存储的旧坐标）
                    mesh_point_3d: corr.mesh_point_3d,  // mesh对应点保持不变
                    mesh_vertex_idx: corr.mesh_vertex_idx
                };
            });

            // 确保发送到后端的是毫米(mm)坐标
            const payload = {
                correspondences: refreshedCorrespondences,
                frame_idx: this.prosthesisManager.currentFrameIdx
            };

            const url = `${API_CONFIG.BASE_URL}${API_CONFIG.ENDPOINTS.COMPUTE_PNP}`;
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload)
            });

            const result = await response.json();

            if (response.ok && result.status === 'ok') {
                this.latestPnPResult = result.data;
                if (this.pnpStatusEl) {
                    const rmseText = result.data && typeof result.data.rmse === 'number'
                        ? `RMSE ${result.data.rmse.toFixed(2)}mm`
                        : '完成';
                    this.pnpStatusEl.textContent = `✅ ${rmseText}`;
                }

                // [新增] 显示PnP使用了多少对应点的详细信息
                if (validCorrespondences.length < allCorrespondences.length) {
                    console.info(
                        `✓ PnP计算成功 (部分对应点可用)\n` +
                        `使用对应点: ${validCorrespondences.length}/${allCorrespondences.length}\n` +
                        `被遮挡: ${allCorrespondences.length - validCorrespondences.length}个`
                    );
                }

                if (this.app && typeof this.app.handlePnPResult === 'function') {
                    this.app.handlePnPResult(result.data);
                }
                if (this.computeICPBtn) {
                    this.computeICPBtn.disabled = false;
                }
            } else {
                const message = result.message || response.statusText || '计算失败';
                if (this.pnpStatusEl) {
                    this.pnpStatusEl.textContent = `⚠️ ${message}`;
                }
                console.error('PnP计算错误:', result);
            }
        } catch (error) {
            console.error('RegistrationPanel: PnP计算失败', error);
            if (this.pnpStatusEl) {
                this.pnpStatusEl.textContent = `⚠️ ${error.message}`;
            }
        } finally {
            this._updateButtonsState();
        }
    }

    async _handleComputeICP() {
        if (!this.latestPnPResult) return;

        const prosthesisIndices = this._getProsthesisMarkerIndices();
        if (prosthesisIndices.length === 0) {
            alert('未找到假肢markers，无法进行ICP');
            return;
        }

        if (this.icpStatusEl) {
            this.icpStatusEl.textContent = '⏳ 计算中...';
        }
        if (this.computeICPBtn) {
            this.computeICPBtn.disabled = true;
        }

        try {
            const payload = {
                pnp_result: this.latestPnPResult,
                frame_idx: this.app ? this.app.getCurrentFrameIdx() : 0,
                prosthesis_marker_indices: prosthesisIndices,
                correspondences: this._getCorrespondences().map(corr => ({
                    marker_idx: corr.marker_idx,
                    marker_3d: corr.marker_3d, // mm
                    mesh_point_3d: corr.mesh_point_3d, // mm
                    mesh_vertex_idx: corr.mesh_vertex_idx
                }))
            };

            const url = `${API_CONFIG.BASE_URL}${API_CONFIG.ENDPOINTS.COMPUTE_ICP}`;
            const response = await fetch(url, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(payload)
            });
            const result = await response.json();

            if (response.ok && result.status === 'ok') {
                this.latestICPResult = result.data;
                const usedICP = result.data && result.data.used_icp !== false;
                const rmseText = result.data && typeof result.data.rmse === 'number'
                    ? `${result.data.rmse.toFixed(2)}mm`
                    : '-';
                if (this.icpStatusEl) {
                    const prefix = usedICP ? '✅' : 'ℹ️';
                    const suffix = usedICP ? '' : ' (使用PnP结果)';
                    this.icpStatusEl.textContent = `${prefix} RMSE ${rmseText} (${result.data.num_inliers} inliers)${suffix}`;
                }
                if (this.computeGlobalBtn) {
                    this.computeGlobalBtn.disabled = false;
                }
                if (this.app && typeof this.app.handleICPResult === 'function') {
                    this.app.handleICPResult(result.data);
                }
            } else {
                const message = result.message || response.statusText || 'ICP失败';
                if (this.icpStatusEl) {
                    this.icpStatusEl.textContent = `⚠️ ${message}`;
                }
            }
        } catch (error) {
            console.error('RegistrationPanel: ICP计算失败', error);
            if (this.icpStatusEl) {
                this.icpStatusEl.textContent = `⚠️ ${error.message}`;
            }
        } finally {
            this._updateButtonsState();
        }
    }

    async _handleGlobalRegistration() {
        const baseResult = this.latestICPResult || this.latestPnPResult;
        if (!baseResult) return;

        const prosthesisIndices = this._getProsthesisMarkerIndices();
        if (prosthesisIndices.length === 0) {
            alert('未找到假肢markers，无法进行全局配准');
            return;
        }

        const startFrame = parseInt(this.startFrameInput ? this.startFrameInput.value : '0', 10) || 0;
        const endFrame = parseInt(this.endFrameInput ? this.endFrameInput.value : `${startFrame}`, 10) || startFrame;
        let baseFrameIdx = this.app ? this.app.getCurrentFrameIdx() : startFrame;
        if (baseResult && baseResult.frame_idx !== undefined && baseResult.frame_idx !== null) {
            const parsedFrame = typeof baseResult.frame_idx === 'number'
                ? baseResult.frame_idx
                : parseInt(baseResult.frame_idx, 10);
            if (!Number.isNaN(parsedFrame)) {
                baseFrameIdx = parsedFrame;
            }
        }

        if (this.globalProgressTextEl) {
            this.globalProgressTextEl.textContent = '排队中...';
        }
        if (this.globalProgressFillEl) {
            this.globalProgressFillEl.style.width = '0%';
        }
        if (this.globalAvgRmseEl) {
            this.globalAvgRmseEl.textContent = '-';
        }
        if (this.computeGlobalBtn) {
            this.computeGlobalBtn.disabled = true;
        }

        this.latestGlobalResult = null;

        if (this.globalPollTimer) {
            clearTimeout(this.globalPollTimer);
            this.globalPollTimer = null;
        }

        try {
            const payload = {
                icp_result: baseResult,
                initial_frame: baseFrameIdx,
                start_frame: startFrame,
                end_frame: endFrame,
                prosthesis_marker_indices: prosthesisIndices,
                correspondences: this._getCorrespondences().map(corr => ({
                    marker_idx: corr.marker_idx,
                    marker_3d: corr.marker_3d, // mm
                    mesh_point_3d: corr.mesh_point_3d, // mm
                    mesh_vertex_idx: corr.mesh_vertex_idx
                }))
            };

            const url = `${API_CONFIG.BASE_URL}${API_CONFIG.ENDPOINTS.GLOBAL_REGISTRATION}`;
            const response = await fetch(url, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(payload)
            });
            const result = await response.json();

            if (response.ok && result.status === 'ok') {
                this.globalJobId = result.job_id;
                if (this.globalProgressTextEl) {
                    this.globalProgressTextEl.textContent = '任务已启动...';
                }
                this._scheduleGlobalStatusPoll();
            } else {
                const message = result.message || response.statusText || '全局配准启动失败';
                if (this.globalProgressTextEl) {
                    this.globalProgressTextEl.textContent = `⚠️ ${message}`;
                }
                if (this.computeGlobalBtn) {
                    this.computeGlobalBtn.disabled = false;
                }
            }
        } catch (error) {
            console.error('RegistrationPanel: 全局配准失败', error);
            if (this.globalProgressTextEl) {
                this.globalProgressTextEl.textContent = `⚠️ ${error.message}`;
            }
            if (this.globalProgressFillEl) {
                this.globalProgressFillEl.style.width = '0%';
            }
            if (this.computeGlobalBtn) {
                this.computeGlobalBtn.disabled = false;
            }
        } finally {
            this._updateButtonsState();
        }
    }

    _getProsthesisMarkerIndices() {
        if (this.prosthesisManager) {
            const manual = this.prosthesisManager.getManualProsthesisMarkers();
            if (manual && manual.length > 0) {
                return manual;
            }
            if (typeof this.prosthesisManager.getProsthesisMarkers === 'function') {
                return this.prosthesisManager.getProsthesisMarkers();
            }
        }
        return [];
    }

    _scheduleGlobalStatusPoll(delay = 500) {
        if (this.globalPollTimer) {
            clearTimeout(this.globalPollTimer);
        }
        this.globalPollTimer = setTimeout(() => this._pollGlobalJobStatus(), delay);
    }

    async _pollGlobalJobStatus() {
        if (!this.globalJobId) return;

        try {
            const url = `${API_CONFIG.BASE_URL}${API_CONFIG.ENDPOINTS.GLOBAL_REGISTRATION_STATUS}?job_id=${this.globalJobId}`;
            const response = await fetch(url);
            const result = await response.json();

            if (response.ok && result.status === 'ok') {
                const data = result.data;
                if (this.globalProgressTextEl) {
                    this.globalProgressTextEl.textContent = data.message || `${data.progress}/${data.total}`;
                }
                if (this.globalProgressFillEl && data.total) {
                    const percent = Math.min(100, Math.round((data.progress / data.total) * 100));
                    this.globalProgressFillEl.style.width = `${percent}%`;
                }

                if (data.state === 'completed') {
                    this._fetchGlobalJobResult();
                } else if (data.state === 'failed') {
                    if (this.globalProgressTextEl) {
                        this.globalProgressTextEl.textContent = `⚠️ ${data.error || '任务失败'}`;
                    }
                    if (this.computeGlobalBtn) {
                        this.computeGlobalBtn.disabled = false;
                    }
                    this.globalJobId = null;
                } else {
                    this._scheduleGlobalStatusPoll();
                }
            } else {
                if (this.globalProgressTextEl) {
                    this.globalProgressTextEl.textContent = `⚠️ ${result.message || response.statusText}`;
                }
                this.globalJobId = null;
                if (this.computeGlobalBtn) {
                    this.computeGlobalBtn.disabled = false;
                }
            }
        } catch (error) {
            console.error('RegistrationPanel: 全局配准状态查询失败', error);
            if (this.globalProgressTextEl) {
                this.globalProgressTextEl.textContent = `⚠️ ${error.message}`;
            }
            this.globalJobId = null;
            if (this.computeGlobalBtn) {
                this.computeGlobalBtn.disabled = false;
            }
        }
    }

    async _fetchGlobalJobResult() {
        if (!this.globalJobId) return;

        try {
            const url = `${API_CONFIG.BASE_URL}${API_CONFIG.ENDPOINTS.GLOBAL_REGISTRATION_RESULT}?job_id=${this.globalJobId}`;
            const response = await fetch(url);
            const result = await response.json();

            if (response.ok && result.status === 'ok') {
                this.latestGlobalResult = result.data;
                if (this.app && typeof this.app.handleGlobalResult === 'function') {
                    this.app.handleGlobalResult(result.data);
                }
                if (this.globalProgressTextEl) {
                    this.globalProgressTextEl.textContent = '✅ 完成';
                }
                if (this.globalAvgRmseEl && result.data && result.data.transforms) {
                    const valid = result.data.transforms.filter(t => typeof t.rmse === 'number');
                    const avg = valid.length > 0 ? valid.reduce((sum, t) => sum + t.rmse, 0) / valid.length : 0;
                    this.globalAvgRmseEl.textContent = `${avg.toFixed(2)}mm`;
                }
            } else {
                if (this.globalProgressTextEl) {
                    this.globalProgressTextEl.textContent = `⚠️ ${result.message || response.statusText}`;
                }
            }
        } catch (error) {
            console.error('RegistrationPanel: 获取全局结果失败', error);
            if (this.globalProgressTextEl) {
                this.globalProgressTextEl.textContent = `⚠️ ${error.message}`;
            }
        } finally {
            this.globalJobId = null;
            if (this.globalPollTimer) {
                clearTimeout(this.globalPollTimer);
                this.globalPollTimer = null;
            }
            if (this.computeGlobalBtn) {
                this.computeGlobalBtn.disabled = false;
            }
        }
    }
}

let _registrationPanelInstance = null;

function getRegistrationPanel() {
    if (_registrationPanelInstance === null) {
        _registrationPanelInstance = new RegistrationPanel();
    }
    return _registrationPanelInstance;
}

function initializeRegistrationPanel(prosthesisManager) {
    const panel = getRegistrationPanel();
    return panel.initialize(prosthesisManager);
}
