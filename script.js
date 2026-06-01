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
let analysisHighlightLayer = null; // Layer to highlight selected queries/Dongs
let currentTheme = 'dark'; // 'dark' or 'light'
let tilesLayer;

// Aggregated Stats
let globalStats = {};
let dongStats = {}; // Stores aggregates by Legal Dong
let sortedDongNames = [];
let redevScores = []; // Calculated redevelopment potential scores
let activeDepthRankType = 'avg-floors'; // Current depth ranking toggle

// Building usage colors palette
const BLDG_PALETTE = ['#38bdf8', '#a855f7', '#eab308', '#22c55e', '#ec4899', '#f97316', '#14b8a6'];

// Charts instances
let landuseChartInstance = null;
let bldgUseChartInstance = null;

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
        
        progressStatus.textContent = '지도 객체 구성 및 분석 레이어 생성 중...';
        
        // Short timeout to allow browser UI thread to update status before heavy parsing
        setTimeout(() => {
            try {
                const geojson = JSON.parse(jsonText);
                allFeatures = geojson.features;
                
                // Render layers on Leaflet
                renderMapLayers(geojson);
                
                // Recalculate statistics (Show loading message inside spinner first)
                progressStatus.textContent = '종합 통계 정보 및 KPI 연산 중...';
                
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
            // Unique ID generation for lookup
            const id = feature.properties.fid || (feature.properties.법정동명 + '_' + feature.properties.JIBUN);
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
                    selectParcel(feature, e.target);
                }
            });

            // Bind Leaflet popup
            layer.bindPopup(createPopupHtml(feature.properties), {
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

// Create beautifully formatted popup content
function createPopupHtml(props) {
    const formatNum = (val) => val ? parseFloat(val).toLocaleString() : '0';
    return `
        <div class="popup-title">${props['건물명'] || '건물명 없음'}</div>
        <div class="popup-row">
            <span class="popup-label">지번</span>
            <span class="popup-value">${props['JIBUN'] || '-'}</span>
        </div>
        <div class="popup-row">
            <span class="popup-label">법정동</span>
            <span class="popup-value">${props['법정동명'] ? props['법정동명'].replace('서울특별시 송파구 ', '') : '-'}</span>
        </div>
        <div class="popup-row">
            <span class="popup-label">용도지역</span>
            <span class="popup-value">${props['용도지역명1'] || '-'}</span>
        </div>
        <div class="popup-row">
            <span class="popup-label">주용도</span>
            <span class="popup-value">${props['주용도코드명'] || '-'}</span>
        </div>
        <div class="popup-row">
            <span class="popup-label">건축면적</span>
            <span class="popup-value">${formatNum(props['건축면적(㎡)'])} ㎡</span>
        </div>
    `;
}

// Handle parcel selection (via click on map or search result)
function selectParcel(feature, layer) {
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

    // Update Bottom Panel Information (하단 상세정보 패널)
    updateBottomDetailPanel(feature.properties);
    
    // Switch to first tab "필지 상세"
    const tabs = document.querySelectorAll('.tab-btn');
    const contents = document.querySelectorAll('.tab-content');
    tabs.forEach(t => t.classList.remove('active'));
    contents.forEach(c => c.classList.add('hidden'));

    const detailTab = Array.from(tabs).find(t => t.dataset.tab === 'tab-detail');
    if (detailTab) detailTab.classList.add('active');
    document.getElementById('tab-detail').classList.remove('hidden');

    // Update Sidebar Detailed attributes view
    updateSelectedParcelContent(feature.properties);
}

// Update and show the Bottom Detail Panel
function updateBottomDetailPanel(props) {
    const panel = document.getElementById('bottom-detail-panel');
    const formatNum = (val) => val ? parseFloat(val).toLocaleString() : '0';

    document.getElementById('panel-bldg-name').textContent = props['건물명'] || '건물명 없음';
    document.getElementById('panel-jibun-badge').textContent = props['JIBUN'] || '지번 없음';

    document.getElementById('p-dong').textContent = props['법정동명'] || '-';
    document.getElementById('p-jibun').textContent = props['JIBUN'] || '-';
    document.getElementById('p-landuse').textContent = props['용도지역명1'] || '-';
    document.getElementById('p-bldg-use').textContent = props['주용도코드명'] || '-';
    document.getElementById('p-bldg-area').textContent = formatNum(props['건축면적(㎡)']) + ' ㎡';
    document.getElementById('p-gross-area').textContent = formatNum(props['연면적(㎡)']) + ' ㎡';
    document.getElementById('p-ground-floors').textContent = (props['지상층수'] || 0) + ' 층';
    document.getElementById('p-basement-floors').textContent = (props['지하층수'] || 0) + ' 층';

    panel.classList.remove('hidden');
}

// Update the Selected Parcel detail tab content
function updateSelectedParcelContent(props) {
    const content = document.getElementById('selected-parcel-content');
    const formatNum = (val) => val ? parseFloat(val).toLocaleString() : '0';
    
    content.innerHTML = `
        <div class="parcel-details">
            <div class="detail-title">${props['건물명'] || '건물명 없음'}</div>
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
            <div class="detail-row">
                <span class="detail-label">주용도코드명</span>
                <span class="detail-value">${props['주용도코드명'] || '-'}</span>
            </div>
            <div class="detail-row">
                <span class="detail-label">건축면적</span>
                <span class="detail-value">${formatNum(props['건축면적(㎡)'])} ㎡</span>
            </div>
            <div class="detail-row">
                <span class="detail-label">연면적</span>
                <span class="detail-value">${formatNum(props['연면적(㎡)'])} ㎡</span>
            </div>
            <div class="detail-row">
                <span class="detail-label">지상층수</span>
                <span class="detail-value">${props['지상층수'] || 0} 층</span>
            </div>
            <div class="detail-row">
                <span class="detail-label">지하층수</span>
                <span class="detail-value">${props['지하층수'] || 0} 층</span>
            </div>
        </div>
    `;
}

// Compute aggregate statistics, build tables, draw charts
function generateStatistics(features) {
    const totalCount = features.length;
    let totalBldgArea = 0;
    let totalGrossArea = 0;
    
    // Buildings count calculation: features with valid non-empty building names
    let totalBuildings = 0;
    
    // Average floors calculation: features with ground floors specified
    let totalGroundFloors = 0;
    let groundFloorsCount = 0;

    const landuseMap = {}; // Holds nested stats by landuse
    const bldgUseMap = {}; // Holds nested stats by bldguse
    
    // Clean states
    dongStats = {};

    // Process all features in one loop
    features.forEach(feat => {
        const props = feat.properties;
        
        const bldgAreaVal = parseFloat(props['건축면적(㎡)']) || 0;
        const grossAreaVal = parseFloat(props['연면적(㎡)']) || 0;
        const groundFloorsVal = parseFloat(props['지상층수']) || 0;
        const hasBldg = props['건물명'] && props['건물명'].trim() !== '';

        // General Sums
        totalBldgArea += bldgAreaVal;
        totalGrossArea += grossAreaVal;
        if (hasBldg) {
            totalBuildings++;
        }
        if (props['지상층수'] !== undefined && props['지상층수'] !== null) {
            totalGroundFloors += groundFloorsVal;
            groundFloorsCount++;
        }

        // Group by Landuse (용도지역명1)
        const luType = props['용도지역명1'] || '기타/미정';
        if (!landuseMap[luType]) {
            landuseMap[luType] = { count: 0, grossArea: 0, groundFloorsSum: 0, floorsCount: 0 };
        }
        landuseMap[luType].count++;
        landuseMap[luType].grossArea += grossAreaVal;
        if (props['지상층수'] !== undefined && props['지상층수'] !== null) {
            landuseMap[luType].groundFloorsSum += groundFloorsVal;
            landuseMap[luType].floorsCount++;
        }

        // Group by Building Usage (주용도코드명)
        const buType = props['주용도코드명'] || '기타/미정';
        if (!bldgUseMap[buType]) {
            bldgUseMap[buType] = { count: 0, grossArea: 0 };
        }
        bldgUseMap[buType].count++;
        bldgUseMap[buType].grossArea += grossAreaVal;

        // Group by Legal Dong (법정동명)
        const rawDong = props['법정동명'] || '미정';
        const dongShort = rawDong.replace('서울특별시 송파구 ', '');
        if (!dongStats[dongShort]) {
            dongStats[dongShort] = {
                fullName: rawDong,
                parcelsCount: 0,
                buildingsCount: 0,
                totalGrossArea: 0,
                totalGroundFloors: 0,
                groundFloorsCount: 0,
                residentialParcels: 0,
                res23Parcels: 0, // 제2종/제3종 주거지역 필지수
                retailParcels: 0, // 근린생활시설 필지수
                landuseList: [],
                bldgUseList: []
            };
        }
        
        const dStat = dongStats[dongShort];
        dStat.parcelsCount++;
        if (hasBldg) {
            dStat.buildingsCount++;
        }
        dStat.totalGrossArea += grossAreaVal;
        if (props['지상층수'] !== undefined && props['지상층수'] !== null) {
            dStat.totalGroundFloors += groundFloorsVal;
            dStat.groundFloorsCount++;
        }
        
        // Track zoning types list
        dStat.landuseList.push(luType);
        dStat.bldgUseList.push(buType);

        // Class 2 & 3 Residential check
        const isRes23 = luType === '제2종일반주거지역' || luType === '제3종일반주거지역';
        if (isRes23) {
            dStat.res23Parcels++;
        }
        
        // Neighborhood Retail checks
        const isRetail = buType === '제1종근린생활시설' || buType.includes('근린생활');
        if (isRetail) {
            dStat.retailParcels++;
        }

        // Residential landuse check (any class)
        const isRes = luType.includes('주거지역');
        if (isRes) {
            dStat.residentialParcels++;
        }
    });

    const avgGroundFloors = groundFloorsCount > 0 ? (totalGroundFloors / groundFloorsCount).toFixed(1) : '0.0';

    // Populate KPI Summary Cards
    document.getElementById('kpi-total-parcels').textContent = totalCount.toLocaleString() + ' 개';
    document.getElementById('kpi-total-buildings').textContent = totalBuildings.toLocaleString() + ' 동';
    document.getElementById('kpi-total-gross-area').textContent = Math.round(totalGrossArea).toLocaleString() + ' ㎡';
    document.getElementById('kpi-avg-floors').textContent = avgGroundFloors + ' 층';

    // 1. Populate Landuse Stats (Table and Chart)
    const sortedLanduse = Object.entries(landuseMap).sort((a, b) => b[1].count - a[1].count);
    const landuseTableBody = document.querySelector('#landuse-table tbody');
    landuseTableBody.innerHTML = '';
    
    sortedLanduse.forEach(([type, stats]) => {
        const pct = ((stats.count / totalCount) * 100).toFixed(2) + '%';
        const avgF = stats.floorsCount > 0 ? (stats.groundFloorsSum / stats.floorsCount).toFixed(1) + '층' : '-';
        const row = document.createElement('tr');
        row.innerHTML = `
            <td>
                <span style="display:inline-block; width:8px; height:8px; border-radius:50%; background-color:${getFeatureColor(type)}; margin-right:6px;"></span>
                ${type}
            </td>
            <td>${stats.count.toLocaleString()}</td>
            <td>${pct}</td>
            <td>${Math.round(stats.grossArea).toLocaleString()} ㎡</td>
            <td>${avgF}</td>
        `;
        landuseTableBody.appendChild(row);
    });

    // 2. Populate Building Usage Stats (Table and Chart)
    const sortedBldgUse = Object.entries(bldgUseMap).sort((a, b) => b[1].count - a[1].count);
    const bldgUseTableBody = document.querySelector('#bldg-use-table tbody');
    bldgUseTableBody.innerHTML = '';
    
    sortedBldgUse.forEach(([type, stats]) => {
        const pct = ((stats.count / totalCount) * 100).toFixed(2) + '%';
        const row = document.createElement('tr');
        row.innerHTML = `
            <td>${type}</td>
            <td>${stats.count.toLocaleString()}</td>
            <td>${pct}</td>
            <td>${Math.round(stats.grossArea).toLocaleString()} ㎡</td>
        `;
        bldgUseTableBody.appendChild(row);
    });

    // 3. Populate Dong Analysis Table (Tab 4)
    sortedDongNames = Object.keys(dongStats).sort((a, b) => dongStats[b].parcelsCount - dongStats[a].parcelsCount);
    const dongTableBody = document.querySelector('#dong-analysis-table tbody');
    dongTableBody.innerHTML = '';

    sortedDongNames.forEach(dongName => {
        const dStat = dongStats[dongName];
        const avgF = dStat.groundFloorsCount > 0 ? (dStat.totalGroundFloors / dStat.groundFloorsCount).toFixed(1) + '층' : '0.0층';
        
        // Mode (most common) landuse and bldguse in this Dong
        const modeLU = getMode(dStat.landuseList);
        const modeBU = getMode(dStat.bldgUseList);

        const row = document.createElement('tr');
        row.innerHTML = `
            <td><strong>${dongName}</strong></td>
            <td>${dStat.parcelsCount.toLocaleString()}</td>
            <td>${dStat.buildingsCount.toLocaleString()}</td>
            <td>${avgF}</td>
            <td>${Math.round(dStat.totalGrossArea).toLocaleString()} ㎡</td>
            <td><span class="badge" style="background-color:rgba(56,189,248,0.06); border-color:rgba(56,189,248,0.1); color:var(--accent-blue); padding:1px 4px; font-size:10px;">${modeLU}</span></td>
            <td><span class="badge" style="background-color:rgba(34,197,94,0.06); border-color:rgba(34,197,94,0.1); color:var(--clr-green); padding:1px 4px; font-size:10px;">${modeBU}</span></td>
        `;
        
        // Dynamic click: centers & highlights Dong
        row.addEventListener('click', () => {
            selectDongForAnalysis(dongName);
        });

        dongTableBody.appendChild(row);
    });

    // Draw Charts and Custom HTML Legends
    renderLanduseChart(sortedLanduse.map(([t, s]) => [t, s.count]), totalCount);
    renderBldgUseChart(sortedBldgUse.map(([t, s]) => [t, s.count]), totalCount);
    
    // Compute Redevelopment Scores & populate
    calculateRedevelopmentScores();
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

// Generate Building Usage Pie Chart via Chart.js with dynamic HTML side legend
function renderBldgUseChart(sortedData, totalCount) {
    const ctx = document.getElementById('bldg-use-chart').getContext('2d');
    
    const labels = sortedData.map(d => d[0]);
    const values = sortedData.map(d => d[1]);
    const bgColors = labels.map((_, i) => BLDG_PALETTE[i % BLDG_PALETTE.length]);

    if (bldgUseChartInstance) {
        bldgUseChartInstance.destroy();
    }

    bldgUseChartInstance = new Chart(ctx, {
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
                legend: { display: false }, // Custom legend
                tooltip: {
                    callbacks: {
                        label: function(context) {
                            const label = context.label || '';
                            const val = context.raw || 0;
                            const pct = ((val / totalCount) * 100).toFixed(1);
                            return ` ${label}: ${val.toLocaleString()}동 (${pct}%)`;
                        }
                    }
                }
            }
        }
    });

    // Create Custom HTML Legend next to the chart
    const legendContainer = document.getElementById('bldg-use-chart-legend');
    legendContainer.innerHTML = '';

    sortedData.forEach(([type, count], index) => {
        const pct = ((count / totalCount) * 100).toFixed(1);
        const bulletColor = BLDG_PALETTE[index % BLDG_PALETTE.length];
        const legendItem = document.createElement('div');
        legendItem.className = 'legend-item';
        legendItem.innerHTML = `
            <div class="legend-label-group">
                <span class="legend-bullet" style="background-color: ${bulletColor}"></span>
                <span class="legend-text" title="${type}">${type}</span>
            </div>
            <span class="legend-pct">${pct}%</span>
        `;
        
        // Hover linkage
        legendItem.addEventListener('mouseenter', () => {
            if (bldgUseChartInstance) {
                bldgUseChartInstance.setActiveElements([{ datasetIndex: 0, index: index }]);
                bldgUseChartInstance.update();
            }
        });
        legendItem.addEventListener('mouseleave', () => {
            if (bldgUseChartInstance) {
                bldgUseChartInstance.setActiveElements([]);
                bldgUseChartInstance.update();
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
    
    if (bldgUseChartInstance) {
        bldgUseChartInstance.data.datasets[0].borderColor = borderCl;
        bldgUseChartInstance.update();
    }
}

// Calculate Redevelopment potential index (0-100) for all Dongs
function calculateRedevelopmentScores() {
    const dongs = Object.entries(dongStats).map(([name, data]) => {
        const avgF = data.groundFloorsCount > 0 ? (data.totalGroundFloors / data.groundFloorsCount) : 0;
        const res23Ratio = data.parcelsCount > 0 ? (data.res23Parcels / data.parcelsCount) : 0;
        const avgGross = data.parcelsCount > 0 ? (data.totalGrossArea / data.parcelsCount) : 0;
        
        return {
            name: name,
            parcelsCount: data.parcelsCount,
            avgFloors: avgF,
            res23Ratio: res23Ratio,
            avgGrossArea: avgGross,
            retailRatio: data.buildingsCount > 0 ? (data.retailParcels / data.buildingsCount) : 0,
            originalData: data
        };
    });

    if (dongs.length === 0) return;

    // Max/min values for normalization
    const floorsVal = dongs.map(d => d.avgFloors);
    const maxF = Math.max(...floorsVal);
    const minF = Math.min(...floorsVal);

    const parcelsVal = dongs.map(d => d.parcelsCount);
    const maxP = Math.max(...parcelsVal);
    const minP = Math.min(...parcelsVal);

    const areaVal = dongs.map(d => d.avgGrossArea);
    const maxA = Math.max(...areaVal);
    const minA = Math.min(...areaVal);

    redevScores = dongs.map(d => {
        // Normalization formulas
        // 1. Lower floors -> Higher score
        const sFloors = maxF !== minF ? (100 * (maxF - d.avgFloors) / (maxF - minF)) : 100;
        // 2. Class 2/3 ratio -> 0 to 100 directly
        const sRes = d.res23Ratio * 100;
        // 3. Higher parcels count -> Higher score
        const sParcels = maxP !== minP ? (100 * (d.parcelsCount - minP) / (maxP - minP)) : 100;
        // 4. Lower average gross area per parcel -> Higher score
        const sArea = maxA !== minA ? (100 * (maxA - d.avgGrossArea) / (maxA - minA)) : 100;

        // Total score is average of the four sub-scores
        const total = (sFloors + sRes + sParcels + sArea) / 4;
        return {
            ...d,
            score: total
        };
    }).sort((a, b) => b.score - a.score);

    renderRedevRankings();
}

// Render Top 5 Redevelopment potential bars
function renderRedevRankings() {
    const container = document.getElementById('redev-ranking-list');
    container.innerHTML = '';

    const top5 = redevScores.slice(0, 5);
    const maxScore = top5.length > 0 ? top5[0].score : 100;

    top5.forEach((d, index) => {
        const rankItem = document.createElement('div');
        rankItem.className = 'ranking-item';
        rankItem.innerHTML = `
            <div class="ranking-info">
                <div class="ranking-label">
                    <span class="ranking-num">${index + 1}</span>
                    <span>${d.name}</span>
                </div>
                <span class="ranking-val">${Math.round(d.score)} 점</span>
            </div>
            <div class="ranking-bar-bg">
                <div class="ranking-bar-fill" style="width: 0%; background: linear-gradient(90deg, #ca8a04 0%, #eab308 100%)"></div>
            </div>
        `;

        rankItem.addEventListener('click', () => {
            selectDongForAnalysis(d.name);
        });

        container.appendChild(rankItem);
        
        setTimeout(() => {
            const fill = rankItem.querySelector('.ranking-bar-fill');
            if (fill) fill.style.width = (d.score / maxScore * 100) + '%';
        }, 50);
    });

    // Populate Dynamic Summary Sentence for Redevelopment Top 1
    const summaryText = document.getElementById('redev-summary-text');
    if (top5.length > 0) {
        const top1 = top5[0];
        summaryText.innerHTML = `
            정량식 탐색 지수 1위인 <strong>${top1.name}</strong>은(는) 제2종/제3종 일반주거지역의 점유비가 <strong>${(top1.res23Ratio * 100).toFixed(0)}%</strong>로 매우 높고, 평균 지상층수가 <strong>${top1.avgFloors.toFixed(1)}층</strong>으로 낮아 저층 주거지 중심의 <strong>도시정비 잠재지역</strong>으로 1순위 해석할 수 있습니다. 2위인 <strong>${top5[1].name}</strong> 역시 낮은 저층 필지 밀집도와 높은 주거 밀도를 나타냅니다.
        `;
    }
}

// Render Depth rankings (Accompanying the toggle buttons)
function renderDepthRankings() {
    const container = document.getElementById('depth-ranking-list');
    container.innerHTML = '';

    let sorted = [];
    if (activeDepthRankType === 'avg-floors') {
        sorted = [...redevScores].sort((a, b) => b.avgFloors - a.avgFloors);
    } else if (activeDepthRankType === 'gross-area') {
        sorted = [...redevScores].sort((a, b) => b.originalData.totalGrossArea - a.originalData.totalGrossArea);
    } else if (activeDepthRankType === 'parcels-count') {
        sorted = [...redevScores].sort((a, b) => b.parcelsCount - a.parcelsCount);
    } else if (activeDepthRankType === 'res2-ratio') {
        // Calculate ratio of 제2종일반주거지역 (specifically)
        sorted = [...redevScores].map(d => {
            const res2Count = allFeatures.filter(f => {
                const dong = (f.properties['법정동명'] || '').replace('서울특별시 송파구 ', '');
                const lu = f.properties['용도지역명1'] || '';
                return dong === d.name && lu === '제2종일반주거지역';
            }).length;
            return {
                ...d,
                res2Ratio: d.parcelsCount > 0 ? (res2Count / d.parcelsCount) : 0
            };
        }).sort((a, b) => b.res2Ratio - a.res2Ratio);
    } else if (activeDepthRankType === 'retail-ratio') {
        sorted = [...redevScores].sort((a, b) => b.retailRatio - a.retailRatio);
    }

    const top5 = sorted.slice(0, 5);
    const maxValue = top5.length > 0 ? (
        activeDepthRankType === 'avg-floors' ? top5[0].avgFloors
        : activeDepthRankType === 'gross-area' ? top5[0].originalData.totalGrossArea
        : activeDepthRankType === 'parcels-count' ? top5[0].parcelsCount
        : activeDepthRankType === 'res2-ratio' ? top5[0].res2Ratio
        : top5[0].retailRatio
    ) : 1;

    top5.forEach((d, index) => {
        let valText = '';
        let fillPct = 0;

        if (activeDepthRankType === 'avg-floors') {
            valText = d.avgFloors.toFixed(1) + ' 층';
            fillPct = (d.avgFloors / maxValue) * 100;
        } else if (activeDepthRankType === 'gross-area') {
            valText = Math.round(d.originalData.totalGrossArea).toLocaleString() + ' ㎡';
            fillPct = (d.originalData.totalGrossArea / maxValue) * 100;
        } else if (activeDepthRankType === 'parcels-count') {
            valText = d.parcelsCount.toLocaleString() + ' 개';
            fillPct = (d.parcelsCount / maxValue) * 100;
        } else if (activeDepthRankType === 'res2-ratio') {
            valText = (d.res2Ratio * 100).toFixed(1) + ' %';
            fillPct = (d.res2Ratio / maxValue) * 100;
        } else if (activeDepthRankType === 'retail-ratio') {
            valText = (d.retailRatio * 100).toFixed(1) + ' %';
            fillPct = (d.retailRatio / maxValue) * 100;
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
                <div class="ranking-bar-fill" style="width: 0%; background: linear-gradient(90deg, #a855f7 0%, #c084fc 100%)"></div>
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

    // Populate Dynamic Summary Narrative for Depth Rankings
    const explText = document.getElementById('rank-explanation-text');
    if (top5.length > 0) {
        const top1 = top5[0];
        if (activeDepthRankType === 'avg-floors') {
            explText.innerHTML = `평균 지상층수 분석 결과, 고층 공동주택 단지가 잘 형성된 <strong>${top1.name} (${top1.avgFloors.toFixed(1)}층)</strong>이 1위로 나타나며 현대적인 고밀도 스카이라인을 구성하고 있습니다.`;
        } else if (activeDepthRankType === 'gross-area') {
            explText.innerHTML = `연면적 부문에서는 대단위 업무단지 및 주거지가 밀집한 <strong>${top1.name}</strong>이 누적 <strong>${Math.round(top1.originalData.totalGrossArea).toLocaleString()}㎡</strong>로 개발 집적밀도 1위를 점유합니다.`;
        } else if (activeDepthRankType === 'parcels-count') {
            explText.innerHTML = `총 필지 점유수 1위는 <strong>${top1.name} (${top1.parcelsCount.toLocaleString()}개)</strong>으로, 관할 행정 구역 대비 필지 분할이 잘 분화된 고밀 필지 밀집구역 성향을 나타냅니다.`;
        } else if (activeDepthRankType === 'res2-ratio') {
            explText.innerHTML = `제2종일반주거지역 비율은 <strong>${top1.name} (${(top1.res2Ratio * 100).toFixed(1)}%)</strong>이 가장 조밀하게 집중되어, 전형적인 송파구 중밀도 배후 거주지의 든든한 축을 나타냅니다.`;
        } else if (activeDepthRankType === 'retail-ratio') {
            explText.innerHTML = `근린생활시설 비율 분석 결과, 모든 동이 <strong>100.0%</strong>에 가까운 높은 정주 편의형 필지비율을 보여 송파구의 생활 밀착 인프라가 대단히 높은 성숙도를 띰을 입증합니다.`;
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
                layer.bindPopup(createPopupHtml(feature.properties), {
                    className: 'custom-popup',
                    maxWidth: 300
                });
                
                layer.on('click', (e) => {
                    const origLayer = layerMap[feature.id];
                    if (origLayer) {
                        selectParcel(feature, origLayer);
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
    const bldgInput = document.getElementById('bldg-search');
    const bldgList = document.getElementById('bldg-autocomplete');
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
            bldgInput.value = ''; // Reset building input
            const id = feat.id;
            const layer = layerMap[id];
            if (layer) {
                selectParcel(feat, layer);
                layer.openPopup();
            }
            jibunList.style.display = 'none';
        });
    });

    // Building Name Search Input
    bldgInput.addEventListener('input', () => {
        const query = bldgInput.value.trim();
        if (query.length < 1) {
            bldgList.style.display = 'none';
            return;
        }

        // Search matching building name (limit to 15 for UI speed)
        const matches = [];
        for (let i = 0; i < allFeatures.length; i++) {
            const feat = allFeatures[i];
            const bldg = feat.properties.건물명 || '';
            if (bldg.toLowerCase().includes(query.toLowerCase())) {
                matches.push(feat);
                if (matches.length >= 15) break;
            }
        }

        renderAutocompleteResults(matches, bldgList, (feat) => {
            bldgInput.value = feat.properties.건물명;
            jibunInput.value = ''; // Reset jibun input
            const id = feat.id;
            const layer = layerMap[id];
            if (layer) {
                selectParcel(feat, layer);
                layer.openPopup();
            }
            bldgList.style.display = 'none';
        });
    });

    // Close autocomplete on click outside
    document.addEventListener('click', (e) => {
        if (e.target !== jibunInput) {
            jibunList.style.display = 'none';
        }
        if (e.target !== bldgInput) {
            bldgList.style.display = 'none';
        }
    });

    // Clear Button clicked
    clearBtn.addEventListener('click', () => {
        jibunInput.value = '';
        bldgInput.value = '';
        jibunList.style.display = 'none';
        bldgList.style.display = 'none';
        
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
                <p>지도에서 필지를 직접 클릭하거나<br>상단에서 지번/건물명으로 검색하여<br>상세 정보를 확인하세요.</p>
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

// Render autocomplete elements
function renderAutocompleteResults(features, listElement, onClickCallback) {
    listElement.innerHTML = '';
    
    if (features.length === 0) {
        listElement.style.display = 'none';
        return;
    }

    features.forEach(feat => {
        const props = feat.properties;
        const bldg = props.건물명 || '건물명 없음';
        const jibun = props.JIBUN || '지번 없음';
        const dong = props.법정동명 ? props.법정동명.replace('서울특별시 송파구 ', '') : '';
        
        const item = document.createElement('div');
        item.className = 'autocomplete-item';
        
        // Create descriptive item label
        item.textContent = `${bldg} (${dong} ${jibun})`;
        
        item.addEventListener('click', () => {
            onClickCallback(feat);
        });
        
        listElement.appendChild(item);
    });

    listElement.style.display = 'block';
}
