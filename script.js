// Map configuration and constants
const MAP_CENTER = [37.5035, 127.1173]; // Center of Songpa-gu, Seoul
const DEFAULT_ZOOM = 14;

// Landuse Color Palette (Standard planning colors, professional HSL/Hex)
const LANDUSE_COLORS = {
    '제1종전용주거지역': '#fef08a', // Yellow 200
    '제1종일반주거지역': '#fde047', // Yellow 300
    '제2종일반주거지역': '#eab308', // Yellow 500 (Primary residential)
    '제3종일반주거지역': '#ca8a04', // Yellow 600
    '준주거지역': '#a16207',       // Yellow 700
    '일반상업지역': '#ef4444',     // Red 500
    '근린상업지역': '#f43f5e',     // Rose 500
    '유통상업지역': '#ec4899',     // Pink 500
    '자연녹지지역': '#22c55e',     // Green 500
    '생산녹지지역': '#15803d',     // Green 700
    '개발제한구역': '#64748b',     // Slate 500 (Restricted)
};
const DEFAULT_COLOR = '#94a3b8'; // Slate 400

// Main Global State
let map;
let geojsonLayer;
let allFeatures = [];
let layerMap = {}; // Maps feature ID to Leaflet layer
let activeLayer = null; // Currently highlighted layer on click
let analysisHighlightLayer = null; // Layer to highlight selected dongs/queries
let currentTheme = 'dark'; // 'dark' or 'light'
let tilesLayer;

// Aggregated Stats
let dongStats = {}; // Stores aggregates by Legal Dong
let sortedDongNames = [];
let activeDepthRankType = 'res-ratio'; // Default depth ranking toggle

// Charts instances
let landuseChartInstance = null;

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    initLucideIcons();
    initMap();
    initThemeToggle();
    initSidebarToggle();
    initTabs();
    initBottomPanel();
    loadGeojsonData();
    initSearch();
    initAnalysisEvents();
});

// Initialize Lucide Icons
function initLucideIcons() {
    if (typeof lucide !== 'undefined') {
        lucide.createIcons();
    }
}

// Initialize Leaflet Map
function initMap() {
    // IMPORTANT: Enable Canvas renderer for fast rendering of 29k+ polygons
    map = L.map('map', {
        renderer: L.canvas(),
        zoomControl: false
    }).setView(MAP_CENTER, DEFAULT_ZOOM);

    // Zoom control at bottom right
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    // Default tile layer (Dark theme)
    setTileLayer('dark');
}

// Set Leaflet Tile Layer based on theme
function setTileLayer(theme) {
    if (tilesLayer) {
        map.removeLayer(tilesLayer);
    }

    let url, attribution;
    if (theme === 'dark') {
        url = 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
        attribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';
    } else {
        url = 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';
        attribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';
    }

    tilesLayer = L.tileLayer(url, {
        attribution: attribution,
        maxZoom: 19
    }).addTo(map);
}

// Theme toggling (Dark/Light)
function initThemeToggle() {
    const toggleBtn = document.getElementById('theme-toggle');
    const sunIcon = document.getElementById('theme-sun-icon');
    const moonIcon = document.getElementById('theme-moon-icon');

    toggleBtn.addEventListener('click', () => {
        if (currentTheme === 'dark') {
            document.body.classList.add('light-theme');
            sunIcon.classList.add('hidden');
            moonIcon.classList.remove('hidden');
            currentTheme = 'light';
        } else {
            document.body.classList.remove('light-theme');
            sunIcon.classList.remove('hidden');
            moonIcon.classList.add('hidden');
            currentTheme = 'dark';
        }
        setTileLayer(currentTheme);
        
        // Update Chart color theme
        updateChartsTheme();
    });
}

// Collapsible statistics panel toggling
function initSidebarToggle() {
    const sidebar = document.getElementById('sidebar');
    const toggleBtn = document.getElementById('sidebar-toggle');

    toggleBtn.addEventListener('click', () => {
        sidebar.classList.toggle('collapsed');
        
        // Leaflet needs to re-calculate container bounds after transition ends
        setTimeout(() => {
            map.invalidateSize({ animate: true });
        }, 320); // Slightly longer than the CSS 300ms transition
    });
}

// Tab switcher logic
function initTabs() {
    const tabs = document.querySelectorAll('.tab-btn');
    const contents = document.querySelectorAll('.tab-content');

    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            tabs.forEach(t => t.classList.remove('active'));
            contents.forEach(c => c.classList.add('hidden'));

            tab.classList.add('active');
            const target = tab.dataset.tab;
            document.getElementById(target).classList.remove('hidden');
            
            // Re-render depth ranking list if tab-depth is clicked
            if (target === 'tab-depth') {
                renderDepthRankings();
            }
        });
    });
}

// Bottom details panel close binding
function initBottomPanel() {
    const closeBtn = document.getElementById('panel-close-btn');
    const panel = document.getElementById('bottom-detail-panel');

    closeBtn.addEventListener('click', () => {
        panel.classList.add('hidden');
        if (activeLayer) {
            geojsonLayer.resetStyle(activeLayer);
            activeLayer = null;
        }
        map.closePopup();
    });
}

// Mode helper: finds most common item in array
function getMode(arr) {
    if (arr.length === 0) return '-';
    const counts = {};
    let modeValue = arr[0];
    let maxCount = 1;
    for (let i = 0; i < arr.length; i++) {
        const val = arr[i];
        if (!val) continue;
        if (counts[val] == null) {
            counts[val] = 1;
        } else {
            counts[val]++;
        }
        if (counts[val] > maxCount) {
            modeValue = val;
            maxCount = counts[val];
        }
    }
    return modeValue;
}

// Fetch GeoJSON with a real-time progress bar
async function loadGeojsonData() {
    const progressBar = document.getElementById('load-progress');
    const progressStatus = document.getElementById('progress-status');
    const overlay = document.getElementById('loading-overlay');

    try {
        progressStatus.textContent = '데이터 요청 중...';
        const response = await fetch('songpa_landuse_final.geojson');
        
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }

        const reader = response.body.getReader();
        // Fallback for Content-Length in case server doesn't provide it
        const contentLength = +response.headers.get('Content-Length') || 22020096; // ~21MB
        let receivedLength = 0;
        let chunks = [];

        while(true) {
            const { done, value } = await reader.read();
            if (done) break;
            
            chunks.push(value);
            receivedLength += value.length;

            const percent = Math.min(100, Math.round((receivedLength / contentLength) * 100));
            progressBar.style.width = percent + '%';
            progressStatus.textContent = `데이터 다운로드 중: ${percent}% (${(receivedLength / 1024 / 1024).toFixed(1)} MB / ${(contentLength / 1024 / 1024).toFixed(1)} MB)`;
        }

        progressStatus.textContent = '공간 데이터 분석 및 데이터 파싱 중...';
        
        // Concat chunks into a single Uint8Array
        let chunksAll = new Uint8Array(receivedLength);
        let position = 0;
        for(let chunk of chunks) {
            chunksAll.set(chunk, position);
            position += chunk.length;
        }

        // Decode Uint8Array to string
        const decoder = new TextDecoder("utf-8");
        const jsonText = decoder.decode(chunksAll);
        
        progressStatus.textContent = '지적 경계망 구성 및 토지 데이터 레이어 생성 중...';
        
        // Short timeout to allow browser UI thread to update status before heavy parsing
        setTimeout(() => {
            try {
                const geojson = JSON.parse(jsonText);
                allFeatures = geojson.features;
                
                // Render layers on Leaflet
                renderMapLayers(geojson);
                
                // Recalculate statistics (Show loading message inside spinner first)
                progressStatus.textContent = '토지이용 통계 정보 및 집계 연산 중...';
                
                setTimeout(() => {
                    generateStatistics(geojson.features);

                    // Hide loading screen
                    overlay.style.opacity = '0';
                    setTimeout(() => {
                        overlay.style.display = 'none';
                    }, 500);
                }, 50);

            } catch (err) {
                console.error("GeoJSON processing failed:", err);
                progressStatus.textContent = `데이터 파싱 오류: ${err.message}`;
            }
        }, 50);

    } catch (err) {
        console.error("Fetch failed:", err);
        progressStatus.textContent = `다운로드 오류: ${err.message}. 새로고침해 주세요.`;
    }
}

// Get color based on Landuse Type (용도지역명1)
function getFeatureColor(useName) {
    if (!useName) return DEFAULT_COLOR;
    return LANDUSE_COLORS[useName] || DEFAULT_COLOR;
}

// Render GeoJSON polygons on the Map
function renderMapLayers(geojson) {
    geojsonLayer = L.geoJSON(geojson, {
        style: (feature) => {
            const useName = feature.properties['용도지역명1'];
            return {
                fillColor: getFeatureColor(useName),
                weight: 0.5,
                opacity: 0.8,
                color: '#1e293b', // Dark Slate border
                fillOpacity: 0.6
            };
        },
        onEachFeature: (feature, layer) => {
            // Explicitly store feature and properties on the layer
            layer.feature = feature;
            layer.properties = feature.properties;

            // Unique ID generation for lookup (PNU -> 법정동명+JIBUN -> L.stamp(layer))
            const pnu = feature.properties.PNU ? feature.properties.PNU.toString().trim() : '';
            const dongJibun = (feature.properties.법정동명 || '') + '_' + (feature.properties.JIBUN || '');
            const id = (pnu !== '') ? pnu : (dongJibun ? dongJibun : L.stamp(layer).toString());
            
            feature.id = id;
            layerMap[id] = layer;

            // Bind click & hover events
            layer.on({
                mouseover: (e) => {
                    const l = e.target;
                    // Don't modify style of active/clicked parcel
                    if (activeLayer !== l) {
                        l.setStyle({
                            weight: 2,
                            color: '#38bdf8', // Accent sky blue
                            fillOpacity: 0.85
                        });
                        l.bringToFront();
                    }
                },
                mouseout: (e) => {
                    const l = e.target;
                    if (activeLayer !== l) {
                        geojsonLayer.resetStyle(l);
                    }
                },
                click: (e) => {
                    selectParcel(e.target);
                }
            });

            // Bind Leaflet popup using layer.properties (no building attributes)
            layer.bindPopup(createPopupHtml(layer.properties), {
                className: 'custom-popup',
                maxWidth: 300
            });
        }
    }).addTo(map);

    // Zoom map to fit the geojson boundary
    if (geojsonLayer.getBounds().isValid()) {
        map.fitBounds(geojsonLayer.getBounds(), { padding: [20, 20] });
    }
}

// Create beautifully formatted popup content (no building attributes)
function createPopupHtml(props) {
    return `
        <div class="popup-title">${props['용도지역명1'] || '용도지역 미지정'}</div>
        <div class="popup-row">
            <span class="popup-label">PNU</span>
            <span class="popup-value">${props['PNU'] || '-'}</span>
        </div>
        <div class="popup-row">
            <span class="popup-label">지번</span>
            <span class="popup-value">${props['JIBUN'] || '-'}</span>
        </div>
        <div class="popup-row">
            <span class="popup-label">법정동</span>
            <span class="popup-value">${props['법정동명'] ? props['법정동명'].replace('서울특별시 송파구 ', '') : '-'}</span>
        </div>
    `;
}

// Handle parcel selection (via click on map or search result)
function selectParcel(layer) {
    // Reset previous active layer styling
    if (activeLayer) {
        geojsonLayer.resetStyle(activeLayer);
    }

    // Set new active layer and style it
    activeLayer = layer;
    activeLayer.setStyle({
        weight: 3,
        color: '#f43f5e', // Highlight with Rose pink border
        fillColor: '#fda4af',
        fillOpacity: 0.9
    });
    activeLayer.bringToFront();

    // Map fly to parcel
    const bounds = activeLayer.getBounds();
    if (bounds.isValid()) {
        map.fitBounds(bounds, { maxZoom: 18, padding: [80, 80], duration: 1.0 });
    }

    const props = layer.properties;

    // Update Bottom Panel Information (하단 상세정보 패널 - no building attributes)
    updateBottomDetailPanel(props);
    
    // Switch to first tab "필지 상세"
    const tabs = document.querySelectorAll('.tab-btn');
    const contents = document.querySelectorAll('.tab-content');
    tabs.forEach(t => t.classList.remove('active'));
    contents.forEach(c => c.classList.add('hidden'));

    const detailTab = Array.from(tabs).find(t => t.dataset.tab === 'tab-detail');
    if (detailTab) detailTab.classList.add('active');
    document.getElementById('tab-detail').classList.remove('hidden');

    // Update Sidebar Detailed attributes view (no building attributes)
    updateSelectedParcelContent(props);
}

// Update and show the Bottom Detail Panel (no building attributes)
function updateBottomDetailPanel(props) {
    const panel = document.getElementById('bottom-detail-panel');

    document.getElementById('panel-landuse-badge').textContent = props['용도지역명1'] || '용도지역 미선택';
    document.getElementById('panel-jibun-badge').textContent = props['JIBUN'] || '지번 없음';

    document.getElementById('p-pnu').textContent = props['PNU'] || '-';
    document.getElementById('p-dong').textContent = props['법정동명'] || '-';
    document.getElementById('p-jibun').textContent = props['JIBUN'] || '-';
    document.getElementById('p-landuse').textContent = props['용도지역명1'] || '-';

    panel.classList.remove('hidden');
}

// Update the Selected Parcel detail tab content (no building attributes)
function updateSelectedParcelContent(props) {
    const content = document.getElementById('selected-parcel-content');
    
    content.innerHTML = `
        <div class="parcel-details">
            <div class="detail-title">${props['용도지역명1'] || '용도지역 미선택'}</div>
            <div class="detail-row">
                <span class="detail-label">PNU (필지코드)</span>
                <span class="detail-value">${props['PNU'] || '-'}</span>
            </div>
            <div class="detail-row">
                <span class="detail-label">지번 (JIBUN)</span>
                <span class="detail-value">${props['JIBUN'] || '-'}</span>
            </div>
            <div class="detail-row">
                <span class="detail-label">법정동명</span>
                <span class="detail-value">${props['법정동명'] || '-'}</span>
            </div>
            <div class="detail-row">
                <span class="detail-label">용도지역명1</span>
                <span class="detail-value">
                    <span style="display:inline-block; width:10px; height:10px; border-radius:50%; background-color:${getFeatureColor(props['용도지역명1'])}; margin-right:5px;"></span>
                    ${props['용도지역명1'] || '-'}
                </span>
            </div>
        </div>
    `;
}

// Compute aggregate statistics, build tables, draw charts
function generateStatistics(features) {
    const totalCount = features.length;
    
    // KPI Landuse Counters
    let resCount = 0;
    let commCount = 0;
    let greenCount = 0;

    const landuseMap = {}; // Holds nested stats by landuse
    
    // Clean states
    dongStats = {};

    // Process all features in one loop
    features.forEach(feat => {
        const props = feat.properties;
        const luType = props['용도지역명1'] || '기타/미정';

        // KPI increments based on landuse type
        if (luType.includes('주거지역')) {
            resCount++;
        } else if (luType.includes('상업지역')) {
            commCount++;
        } else if (luType.includes('녹지지역') || luType.includes('개발제한구역')) {
            greenCount++;
        }

        // Group by Landuse (용도지역명1)
        if (!landuseMap[luType]) {
            landuseMap[luType] = { count: 0 };
        }
        landuseMap[luType].count++;

        // Group by Legal Dong (법정동명)
        const rawDong = props['법정동명'] || '미정';
        const dongShort = rawDong.replace('서울특별시 송파구 ', '');
        if (!dongStats[dongShort]) {
            dongStats[dongShort] = {
                fullName: rawDong,
                parcelsCount: 0,
                residentialParcels: 0,
                commercialParcels: 0,
                greenParcels: 0,
                landuseList: []
            };
        }
        
        const dStat = dongStats[dongShort];
        dStat.parcelsCount++;
        dStat.landuseList.push(luType);

        if (luType.includes('주거지역')) {
            dStat.residentialParcels++;
        } else if (luType.includes('상업지역')) {
            dStat.commercialParcels++;
        } else if (luType.includes('녹지지역') || luType.includes('개발제한구역')) {
            dStat.greenParcels++;
        }
    });

    const otherCount = totalCount - (resCount + commCount + greenCount);

    // Populate KPI Summary Cards (Refocused on Land Use)
    document.getElementById('kpi-total-parcels').textContent = totalCount.toLocaleString() + ' 개';
    document.getElementById('kpi-res-parcels').textContent = resCount.toLocaleString() + ' 개';
    document.getElementById('kpi-comm-parcels').textContent = commCount.toLocaleString() + ' 개';
    document.getElementById('kpi-green-parcels').textContent = (greenCount + otherCount).toLocaleString() + ' 개';

    // 1. Populate Landuse Stats (Table and Chart)
    const sortedLanduse = Object.entries(landuseMap).sort((a, b) => b[1].count - a[1].count);
    const landuseTableBody = document.querySelector('#landuse-table tbody');
    landuseTableBody.innerHTML = '';
    
    sortedLanduse.forEach(([type, stats]) => {
        const pct = ((stats.count / totalCount) * 100).toFixed(2) + '%';
        const row = document.createElement('tr');
        row.innerHTML = `
            <td>
                <span style="display:inline-block; width:8px; height:8px; border-radius:50%; background-color:${getFeatureColor(type)}; margin-right:6px;"></span>
                ${type}
            </td>
            <td>${stats.count.toLocaleString()}</td>
            <td>${pct}</td>
        `;
        landuseTableBody.appendChild(row);
    });

    // 2. Populate Dong Analysis Table (Tab 3 - no building attributes)
    sortedDongNames = Object.keys(dongStats).sort((a, b) => dongStats[b].parcelsCount - dongStats[a].parcelsCount);
    const dongTableBody = document.querySelector('#dong-analysis-table tbody');
    dongTableBody.innerHTML = '';

    sortedDongNames.forEach(dongName => {
        const dStat = dongStats[dongName];
        
        const modeLU = getMode(dStat.landuseList);
        const resRatio = dStat.parcelsCount > 0 ? ((dStat.residentialParcels / dStat.parcelsCount) * 100).toFixed(1) + '%' : '0.0%';
        const commRatio = dStat.parcelsCount > 0 ? ((dStat.commercialParcels / dStat.parcelsCount) * 100).toFixed(1) + '%' : '0.0%';
        const greenRatio = dStat.parcelsCount > 0 ? ((dStat.greenParcels / dStat.parcelsCount) * 100).toFixed(1) + '%' : '0.0%';

        const row = document.createElement('tr');
        row.innerHTML = `
            <td><strong>${dongName}</strong></td>
            <td>${dStat.parcelsCount.toLocaleString()}</td>
            <td><span class="badge" style="background-color:rgba(56,189,248,0.06); border-color:rgba(56,189,248,0.1); color:var(--accent-blue); padding:1px 4px; font-size:10px;">${modeLU}</span></td>
            <td>${resRatio}</td>
            <td>${commRatio}</td>
            <td>${greenRatio}</td>
        `;
        
        // Dynamic click: centers & highlights Dong
        row.addEventListener('click', () => {
            selectDongForAnalysis(dongName);
        });

        dongTableBody.appendChild(row);
    });

    // Draw Charts and Custom HTML Legends
    renderLanduseChart(sortedLanduse.map(([t, s]) => [t, s.count]), totalCount);
}

// Generate Landuse Pie Chart via Chart.js with dynamic HTML side legend
function renderLanduseChart(sortedData, totalCount) {
    const ctx = document.getElementById('landuse-chart').getContext('2d');
    
    const labels = sortedData.map(d => d[0]);
    const values = sortedData.map(d => d[1]);
    const bgColors = labels.map(label => getFeatureColor(label));

    if (landuseChartInstance) {
        landuseChartInstance.destroy();
    }

    landuseChartInstance = new Chart(ctx, {
        type: 'pie',
        data: {
            labels: labels,
            datasets: [{
                data: values,
                backgroundColor: bgColors,
                borderWidth: 1,
                borderColor: currentTheme === 'dark' ? '#131b2e' : '#ffffff'
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false }, // Using custom HTML legend next to chart
                tooltip: {
                    callbacks: {
                        label: function(context) {
                            const label = context.label || '';
                            const val = context.raw || 0;
                            const pct = ((val / totalCount) * 100).toFixed(1);
                            return ` ${label}: ${val.toLocaleString()}개 (${pct}%)`;
                        }
                    }
                }
            }
        }
    });

    // Create Custom HTML Legend next to the chart
    const legendContainer = document.getElementById('landuse-chart-legend');
    legendContainer.innerHTML = '';

    sortedData.forEach(([type, count], index) => {
        const pct = ((count / totalCount) * 100).toFixed(1);
        const legendItem = document.createElement('div');
        legendItem.className = 'legend-item';
        legendItem.innerHTML = `
            <div class="legend-label-group">
                <span class="legend-bullet" style="background-color: ${getFeatureColor(type)}"></span>
                <span class="legend-text" title="${type}">${type}</span>
            </div>
            <span class="legend-pct">${pct}%</span>
        `;
        
        // Interactive Hover Effect linking Legend with Chart.js Slices
        legendItem.addEventListener('mouseenter', () => {
            if (landuseChartInstance) {
                landuseChartInstance.setActiveElements([{ datasetIndex: 0, index: index }]);
                landuseChartInstance.update();
            }
        });
        legendItem.addEventListener('mouseleave', () => {
            if (landuseChartInstance) {
                landuseChartInstance.setActiveElements([]);
                landuseChartInstance.update();
            }
        });

        legendContainer.appendChild(legendItem);
    });
}

// Update charts styles dynamically when swapping Dark/Light mode
function updateChartsTheme() {
    const borderCl = currentTheme === 'dark' ? '#131b2e' : '#ffffff';
    
    if (landuseChartInstance) {
        landuseChartInstance.data.datasets[0].borderColor = borderCl;
        landuseChartInstance.update();
    }
}

// Render Depth rankings (Accompanying the toggle buttons - landuse ratios only)
function renderDepthRankings() {
    const container = document.getElementById('depth-ranking-list');
    container.innerHTML = '';

    let sorted = [];
    
    // Convert dong stats to list for sorting
    const dongs = Object.entries(dongStats).map(([name, data]) => {
        const resR = data.parcelsCount > 0 ? (data.residentialParcels / data.parcelsCount) : 0;
        const commR = data.parcelsCount > 0 ? (data.commercialParcels / data.parcelsCount) : 0;
        const greenR = data.parcelsCount > 0 ? (data.greenParcels / data.parcelsCount) : 0;
        return {
            name: name,
            parcelsCount: data.parcelsCount,
            resRatio: resR,
            commRatio: commR,
            greenRatio: greenR
        };
    });

    if (activeDepthRankType === 'res-ratio') {
        sorted = [...dongs].sort((a, b) => b.resRatio - a.resRatio);
    } else if (activeDepthRankType === 'comm-ratio') {
        sorted = [...dongs].sort((a, b) => b.commRatio - a.commRatio);
    } else if (activeDepthRankType === 'green-ratio') {
        sorted = [...dongs].sort((a, b) => b.greenRatio - a.greenRatio);
    }

    const top5 = sorted.slice(0, 5);
    const maxValue = top5.length > 0 ? (
        activeDepthRankType === 'res-ratio' ? top5[0].resRatio
        : activeDepthRankType === 'comm-ratio' ? top5[0].commRatio
        : top5[0].greenRatio
    ) : 1;

    top5.forEach((d, index) => {
        let valText = '';
        let fillPct = 0;
        let barColor = '#38bdf8'; // sky blue

        if (activeDepthRankType === 'res-ratio') {
            valText = (d.resRatio * 100).toFixed(1) + ' %';
            fillPct = (d.resRatio / (maxValue || 1)) * 100;
            barColor = '#eab308'; // Yellow for residential
        } else if (activeDepthRankType === 'comm-ratio') {
            valText = (d.commRatio * 100).toFixed(1) + ' %';
            fillPct = (d.commRatio / (maxValue || 1)) * 100;
            barColor = '#ef4444'; // Red for commercial
        } else if (activeDepthRankType === 'green-ratio') {
            valText = (d.greenRatio * 100).toFixed(1) + ' %';
            fillPct = (d.greenRatio / (maxValue || 1)) * 100;
            barColor = '#22c55e'; // Green for green/parks
        }

        const rankItem = document.createElement('div');
        rankItem.className = 'ranking-item';
        rankItem.innerHTML = `
            <div class="ranking-info">
                <div class="ranking-label">
                    <span class="ranking-num">${index + 1}</span>
                    <span>${d.name}</span>
                </div>
                <span class="ranking-val">${valText}</span>
            </div>
            <div class="ranking-bar-bg">
                <div class="ranking-bar-fill" style="width: 0%; background: ${barColor}"></div>
            </div>
        `;

        rankItem.addEventListener('click', () => {
            selectDongForAnalysis(d.name);
        });

        container.appendChild(rankItem);

        setTimeout(() => {
            const fill = rankItem.querySelector('.ranking-bar-fill');
            if (fill) fill.style.width = fillPct + '%';
        }, 50);
    });

    // Populate Dynamic Summary Narrative for Landuse Ratios
    const explText = document.getElementById('rank-explanation-text');
    if (top5.length > 0) {
        const top1 = top5[0];
        if (activeDepthRankType === 'res-ratio') {
            explText.innerHTML = `주거지역 비율 분석 결과, <strong>${top1.name}</strong>이(가) 주거지역 비중 <strong>${(top1.resRatio * 100).toFixed(1)}%</strong>로 송파구 내에서 가장 높은 주거밀도를 보이며 조용한 대규모 배후 거주지의 주축을 담당하고 있습니다.`;
        } else if (activeDepthRankType === 'comm-ratio') {
            explText.innerHTML = `상업지역 비율 분석 결과, 역세권 상권과 대규모 오피스 단지가 발달한 <strong>${top1.name}</strong>이(가) 상업 점유 비율 <strong>${(top1.commRatio * 100).toFixed(1)}%</strong>로 업무·상업 중심지 역할을 활발하게 수행하고 있습니다.`;
        } else if (activeDepthRankType === 'green-ratio') {
            explText.innerHTML = `자연녹지 및 개발제한구역 비율 분석 결과, <strong>${top1.name}</strong>이(가) 녹지지역 비중 <strong>${(top1.greenRatio * 100).toFixed(1)}%</strong>로 가장 높은 청정 녹지대 분포를 보이고 있어 송파구의 대표적인 녹지 완충 지대 역할을 수행하고 있습니다.`;
        }
    }
}

// Initialize dynamic rankings toggle clicks
function initAnalysisEvents() {
    const rankButtons = document.querySelectorAll('[data-depth-rank]');
    rankButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            rankButtons.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            activeDepthRankType = btn.dataset.depthRank;
            renderDepthRankings();
        });
    });
}

// Select Dong Helper: pans map, switches tabs, highlights bounds
function selectDongForAnalysis(dongShortName) {
    // 1. Highlight target Dong's parcels on the map
    if (analysisHighlightLayer) {
        map.removeLayer(analysisHighlightLayer);
        analysisHighlightLayer = null;
    }

    const dongFeatures = allFeatures.filter(f => {
        const dong = (f.properties['법정동명'] || '').replace('서울특별시 송파구 ', '');
        return dong === dongShortName;
    });

    if (dongFeatures.length > 0) {
        analysisHighlightLayer = L.geoJSON({
            type: "FeatureCollection",
            features: dongFeatures
        }, {
            style: {
                fillColor: '#22c55e', // Highlight Dongs in green
                weight: 1.5,
                color: '#15803d',
                opacity: 0.9,
                fillOpacity: 0.35
            },
            onEachFeature: (feature, layer) => {
                layer.feature = feature;
                layer.properties = feature.properties;

                layer.bindPopup(createPopupHtml(layer.properties), {
                    className: 'custom-popup',
                    maxWidth: 300
                });
                
                layer.on('click', (e) => {
                    const origLayer = layerMap[feature.id];
                    if (origLayer) {
                        selectParcel(origLayer);
                    }
                });
            }
        }).addTo(map);

        // Zoom map to fit Dong bounds
        const bounds = analysisHighlightLayer.getBounds();
        if (bounds.isValid()) {
            map.fitBounds(bounds, { padding: [50, 50], duration: 1.2 });
        }
    }
}

// Autocomplete Search Engine Implementation
function initSearch() {
    const jibunInput = document.getElementById('jibun-search');
    const jibunList = document.getElementById('jibun-autocomplete');
    const dongInput = document.getElementById('dong-search');
    const dongList = document.getElementById('dong-autocomplete');
    const clearBtn = document.getElementById('search-clear-btn');
    const bottomPanel = document.getElementById('bottom-detail-panel');

    // Jibun Search Input
    jibunInput.addEventListener('input', () => {
        const query = jibunInput.value.trim();
        if (query.length < 1) {
            jibunList.style.display = 'none';
            return;
        }

        // Search matching features (limit to 15 for UI speed)
        const matches = [];
        for (let i = 0; i < allFeatures.length; i++) {
            const feat = allFeatures[i];
            const jibun = feat.properties.JIBUN || '';
            if (jibun.toLowerCase().includes(query.toLowerCase())) {
                matches.push(feat);
                if (matches.length >= 15) break;
            }
        }

        renderAutocompleteResults(matches, jibunList, (feat) => {
            jibunInput.value = feat.properties.JIBUN;
            dongInput.value = ''; // Reset dong input
            const id = feat.id;
            const layer = layerMap[id];
            if (layer) {
                selectParcel(layer);
                layer.openPopup();
            }
            jibunList.style.display = 'none';
        });
    });

    // Dong Name Search Input
    dongInput.addEventListener('input', () => {
        const query = dongInput.value.trim();
        if (query.length < 1) {
            dongList.style.display = 'none';
            return;
        }

        // Search unique matching dongs
        const matchNames = sortedDongNames.filter(dong => dong.toLowerCase().includes(query.toLowerCase())).slice(0, 10);
        
        renderDongAutocompleteResults(matchNames, dongList, (dongName) => {
            dongInput.value = dongName;
            jibunInput.value = ''; // Reset jibun input
            selectDongForAnalysis(dongName);
            dongList.style.display = 'none';
            
            // Switch to depth tab to see stats
            const tabs = document.querySelectorAll('.tab-btn');
            const contents = document.querySelectorAll('.tab-content');
            tabs.forEach(t => t.classList.remove('active'));
            contents.forEach(c => c.classList.add('hidden'));

            const depthTab = Array.from(tabs).find(t => t.dataset.tab === 'tab-depth');
            if (depthTab) depthTab.classList.add('active');
            document.getElementById('tab-depth').classList.remove('hidden');
            renderDepthRankings();
        });
    });

    // Close autocomplete on click outside
    document.addEventListener('click', (e) => {
        if (e.target !== jibunInput) {
            jibunList.style.display = 'none';
        }
        if (e.target !== dongInput) {
            dongList.style.display = 'none';
        }
    });

    // Clear Button clicked
    clearBtn.addEventListener('click', () => {
        jibunInput.value = '';
        dongInput.value = '';
        jibunList.style.display = 'none';
        dongList.style.display = 'none';
        
        // Reset selections
        if (activeLayer) {
            geojsonLayer.resetStyle(activeLayer);
            activeLayer = null;
        }
        
        // Clear Highlight Layer if exists
        if (analysisHighlightLayer) {
            map.removeLayer(analysisHighlightLayer);
            analysisHighlightLayer = null;
        }

        // Hide Bottom Panel (하단 상세정보 패널)
        bottomPanel.classList.add('hidden');

        // Reset sidebar selection detail tab to empty
        document.getElementById('selected-parcel-content').innerHTML = `
            <div class="empty-selection">
                <i data-lucide="mouse-pointer-click"></i>
                <p>지도에서 필지를 직접 클릭하거나<br>상단에서 지번/법정동명으로 검색하여<br>상세 정보를 확인하세요.</p>
            </div>
        `;
        initLucideIcons();

        // Reset map zoom to fit bounds
        if (geojsonLayer && geojsonLayer.getBounds().isValid()) {
            map.fitBounds(geojsonLayer.getBounds(), { padding: [20, 20] });
        }
        map.closePopup();
    });
}

// Render autocomplete elements for Jibun
function renderAutocompleteResults(features, listElement, onClickCallback) {
    listElement.innerHTML = '';
    
    if (features.length === 0) {
        listElement.style.display = 'none';
        return;
    }

    features.forEach(feat => {
        const props = feat.properties;
        const lu = props.용도지역명1 || '용도지역 미선택';
        const jibun = props.JIBUN || '지번 없음';
        const dong = props.법정동명 ? props.법정동명.replace('서울특별시 송파구 ', '') : '';
        
        const item = document.createElement('div');
        item.className = 'autocomplete-item';
        item.textContent = `${dong} ${jibun} (${lu})`;
        
        item.addEventListener('click', () => {
            onClickCallback(feat);
        });
        
        listElement.appendChild(item);
    });

    listElement.style.display = 'block';
}

// Render autocomplete elements for Dongs
function renderDongAutocompleteResults(dongNames, listElement, onClickCallback) {
    listElement.innerHTML = '';
    
    if (dongNames.length === 0) {
        listElement.style.display = 'none';
        return;
    }

    dongNames.forEach(dong => {
        const item = document.createElement('div');
        item.className = 'autocomplete-item';
        item.textContent = `${dong}`;
        
        item.addEventListener('click', () => {
            onClickCallback(dong);
        });
        
        listElement.appendChild(item);
    });

    listElement.style.display = 'block';
}
