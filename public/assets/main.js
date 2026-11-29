/**
 * 오늘의 올팍핏 (Today's Olpark Fit) — Interactive Frontend Application
 * 한국체육산업개발(주) 공공데이터 12개 기능군(15개 세부 PK · 실측 42,823행) + 외부 3종 융합 프로토타입
 */

'use strict';

(() => {
  /* =========================================================================
     State & Configuration
     ========================================================================= */
  const state = {
    activeTab: 'dashboard',
    scenario: 'normal', // 'normal' | 'weather' | 'closure'
    selectedCenterId: 'all',
    mapSelectedCenterId: null,
    seniorMode: false,
    noticeCategory: 'all',
    videoCategory: 'all',
    opsFilter: 'all',
    selectedHeatmapCell: null, // { centerId, hour }
    data: {
      centers: [],
      courses: [],
      coursesMeta: {},
      videos: [],
      videosMeta: {},
      routines30: [],
      notices: [],
      utilization: null,
      schemaAudit: null,
    },
    coach: {
      query: '',
      age: '2030',
      grade: '3등급',
      goal: '체중감량',
      time: 'evening',
      center: 'all',
      budget: 110000,
    },
    planB: {
      selectedVideoId: null,
      currentStepIdx: 0, // 0: warmup 5m, 1: main 20m, 2: cooldown 5m
      remainingSec: 300,
      running: false,
      timerHandle: null,
      completedSteps: [false, false, false],
    },
  };

  // Map UI scenario key -> utilization.json & notices.json key
  const SCENARIO_TO_DATA_KEY = {
    normal: 'normal',
    weather: 'rain_dust',
    closure: 'pool_maintenance',
  };

  // Dedicated non-overlapping SVG coordinates on the 760x390 3-Region Metro Map
  const MAP_LAYOUT_COORDS = {
    ilsan: { x: 130, y: 112, regionLabel: '고양 일산' },
    olympic_sports: { x: 368, y: 158, regionLabel: '서울 송파' },
    olympic_pool: { x: 560, y: 158, regionLabel: '서울 송파' },
    olympic_tennis: { x: 368, y: 214, regionLabel: '서울 송파' },
    olpark_soccer: { x: 560, y: 214, regionLabel: '서울 송파' },
    bundang: { x: 560, y: 326, regionLabel: '성남 분당' },
  };

  const HOURS = Array.from({ length: 17 }, (_, i) => i + 6); // 06:00 ~ 22:00

  const SCENARIO_PROFILES = {
    normal: {
      chip: 'AI 06:00 일일 브리핑 · 정상 쾌적',
      headline: '오늘 5대 거점 야외·실내 운동 모두 쾌적! 송파·분당·일산 6개 시설 정상 운영',
      subtext: '기온 14.2°C·강수확률 10%·초미세먼지 좋음(12㎍/㎥). 올림픽테니스장·올팍축구장 야외 이용 및 비피크 골든타임 방문이 최적입니다.',
      ctaText: '시간대별 예상혼잡 히트맵 보기 →',
      ctaTab: 'heatmap',
      weather: [
        { label: '기온', value: '14.2°C' },
        { label: '체감온도', value: '12.8°C' },
        { label: '강수확률', value: '10%' },
        { label: 'PM2.5', value: '12㎍/㎥ 좋음' },
      ],
      voiceText: '오늘의 올팍핏 음성 안내입니다. 현재 서울 송파, 성남 분당, 고양 일산 6개 공공 스포츠시설 모두 정상 운영 중입니다. 초미세먼지 좋음, 기온 14.2도로 야외와 실내 운동 모두 쾌적합니다.',
    },
    weather: {
      chip: '🚨 기상·대기질 이상감지 · Plan B 자동권고',
      headline: '우천(강수 85%)·초미세먼지 매우나쁨(89㎍/㎥) 경보 — 실내 대체·Plan B 30분 홈트 즉시 전환',
      subtext: '야외 올림픽테니스장·올팍축구장 이용 자제를 권고합니다(실측 15133891 강수기 이용률 -67.6%). 실내 대체 종목 또는 30분 홈트로 운동 습관을 지키세요.',
      ctaText: '⚡ Plan B 30분 대체 홈트 시작 →',
      ctaTab: 'plan-b',
      weather: [
        { label: '기온', value: '9.6°C' },
        { label: '체감온도', value: '6.4°C' },
        { label: '강수확률', value: '85% 비' },
        { label: 'PM2.5', value: '89㎍/㎥ 매우나쁨' },
      ],
      voiceText: '기상 및 미세먼지 주의 안내입니다. 현재 강수확률 85퍼센트, 초미세먼지 매우나쁨 단계로 야외 테니스장과 축구장 이용을 자제해 주세요. 실내 대체 종목이나 오늘의 30분 홈트레이닝으로 바로 전환하실 수 있습니다.',
    },
    closure: {
      chip: '🚫 실시간 Open API 공지 이상감지 · 임시 휴관',
      headline: '올림픽수영장 수질점검·여과기 교체 임시 휴관 감지 — 대체 거점·30분 홈트 자동 매칭',
      subtext: 'PK 15059528(KSCswno) 실시간 공지 API에서 휴관이 탐지되었습니다. 헛걸음 방지를 위해 인근 올림픽스포츠센터 실내 종목 또는 Plan B 30분 홈트로 안내합니다.',
      ctaText: '⚡ 수영장 휴관 Plan B 대체 플랜 보기 →',
      ctaTab: 'plan-b',
      weather: [
        { label: '기온', value: '13.5°C' },
        { label: '수영장 상태', value: '임시 휴관' },
        { label: '인근 대체', value: '올림픽센터 정상' },
        { label: 'PM2.5', value: '14㎍/㎥ 좋음' },
      ],
      voiceText: '긴급 시설 휴관 안내입니다. 올림픽수영장이 오늘 수질 점검으로 임시 휴관합니다. 헛걸음하지 마시고 인근 올림픽스포츠센터 실내 운동이나 30분 대체 홈트레이닝을 이용해 주세요.',
    },
  };

  /* =========================================================================
     Utility Helpers
     ========================================================================= */
  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatKRW(val) {
    const num = Number(val);
    if (!Number.isFinite(num) || num <= 0) return '무료/별도문의';
    return `${num.toLocaleString('ko-KR')}원`;
  }

  function canonicalCenterKey(center) {
    const raw = `${center.id || ''} ${center.name || ''}`.toLowerCase();
    if (raw.includes('수영') || raw.includes('pool')) return 'olympic_pool';
    if (raw.includes('테니스') || raw.includes('tennis')) return 'olympic_tennis';
    if (raw.includes('축구') || raw.includes('soccer')) return 'olpark_soccer';
    if (raw.includes('분당') || raw.includes('bundang')) return 'bundang';
    if (raw.includes('일산') || raw.includes('ilsan')) return 'ilsan';
    return 'olympic_sports';
  }

  function getCenterById(id) {
    return state.data.centers.find((c) => c.id === id || c._key === id) || state.data.centers[0] || null;
  }

  async function fetchJson(url) {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res.json();
  }

  /* =========================================================================
     Native Data Normalizers (100% aligned with data-builder JSON schemas)
     ========================================================================= */
  function normalizeCenters(raw) {
    const arr = Array.isArray(raw) ? raw : (raw && raw.centers) || [];
    return arr.map((c) => {
      const key = canonicalCenterKey(c);
      const layout = MAP_LAYOUT_COORDS[key] || { x: 360, y: 190, regionLabel: c.region || '수도권' };
      const isOutdoor = c.indoor === false || String(c.facility_type || '').includes('야외');
      const pks = Array.isArray(c.dataset_pks) ? c.dataset_pks : [];
      return {
        id: c.id || key,
        _key: key,
        name: c.name,
        shortName: c.short_name || c.name,
        region: c.region || layout.regionLabel,
        regionFull: c.region_full || c.region || '',
        address: c.address || '',
        phone: c.phone || '',
        isOutdoor,
        typeLabel: c.facility_type || (isOutdoor ? '야외' : '실내'),
        hours: c.operating_hours || '평일 06:00~22:00',
        sports: Array.isArray(c.sports) ? c.sports : [],
        sourcePk: pks[0] || '15056513',
        datasetPks: pks,
        summaryStats: c.summary_stats || {},
        mapX: layout.x,
        mapY: layout.y,
      };
    });
  }

  function normalizeCourses(raw) {
    const arr = Array.isArray(raw) ? raw : (raw && raw.courses) || [];
    return arr.map((item) => {
      const startTime = item.start_time || '09:00';
      const endTime = item.end_time || '09:50';
      const startHour = parseInt(String(startTime).split(':')[0], 10) || 9;
      return {
        id: item.id,
        centerId: item.center_id,
        centerKey: canonicalCenterKey({ id: item.center_id, name: item.center_name }),
        centerName: item.center_name,
        region: item.region || '',
        name: item.title,
        category: item.category,
        days: item.days || '월·수·금',
        startTime,
        endTime,
        startHour,
        timeSlot: item.time_slot || '',
        timeRange: `${startTime}~${endTime}`,
        capacity: Number(item.capacity || 25),
        fee: Number(item.fee_krw || 0),
        target: item.target_group || '성인',
        level: item.level || '초·중급',
        gradeTags: Array.isArray(item.fitness100_tags) ? item.fitness100_tags : ['2등급', '3등급'],
        goals: Array.isArray(item.goals) ? item.goals : [],
        intensity: item.intensity || '중',
        indoor: item.indoor !== false,
        sourcePk: String(item.source_pk || '15110953'),
        updateCycle: item.update_cycle || '반기',
        diffStatus: item.diff_status || '정상모집',
        diffDetail: item.diff_detail || '',
        closingRisk: item.closing_risk || '보통',
        description: item.description || '',
        registerUrl: item.register_url || '',
      };
    });
  }

  function normalizeVideos(raw) {
    const arr = Array.isArray(raw) ? raw : (raw && raw.videos) || [];
    return arr.map((v) => ({
      id: v.id,
      sourceSeq: v.source_seq,
      sourcePk: String(v.source_pk || '15119388'),
      title: v.title,
      category: v.category || '필라테스',
      durationMin: Number(v.duration_min || 20),
      planBSlot: v.plan_b_slot || 'main',
      intensity: v.intensity || '중',
      views: Number(v.views || 0),
      registeredDate: v.registered_date || '',
      conditions: Array.isArray(v.target_condition) ? v.target_condition : ['우천대체'],
      url: v.url || 'https://www.data.go.kr/data/15119388/fileData.do',
    }));
  }

  function normalizeNotices(raw) {
    const arr = Array.isArray(raw) ? raw : (raw && raw.notices) || [];
    return arr.map((n) => ({
      id: n.id,
      centerId: n.center_id,
      centerKey: canonicalCenterKey({ id: n.center_id, name: n.center_name }),
      centerName: n.center_name,
      sourcePk: String(n.source_pk || '15056513'),
      apiEndpoint: n.api_endpoint || '',
      date: n.date || '2026-11-29',
      title: n.raw_title,
      body: n.raw_body || '',
      category: n.ai_category || '접수안내',
      severity: String(n.ai_severity || 'info').toLowerCase(),
      summary: n.ai_summary_1line || n.raw_title,
      action: n.recommended_action || '방문 전 일정 확인 권장',
      planBTrigger: Boolean(n.plan_b_trigger),
      scenarioMode: n.scenario_mode || 'always',
      verifiedReal: Boolean(n.verified_real_notice),
    }));
  }

  /* =========================================================================
     Demand Congestion Index Accessor (Verified utilization.json)
     ========================================================================= */
  function getHourCongestion(center, hour) {
    const util = state.data.utilization;
    const scKey = SCENARIO_TO_DATA_KEY[state.scenario] || 'normal';
    const slots = util && util.hourly_congestion && util.hourly_congestion[scKey] && util.hourly_congestion[scKey][center._key];

    if (Array.isArray(slots)) {
      const found = slots.find((s) => Number(s.hour) === Number(hour));
      if (found) {
        return {
          score: Math.round(Number(found.dci_score || 0)),
          scoreExact: Number(found.dci_score || 0).toFixed(1),
          level: found.level || '보통',
          closed: Boolean(found.closed),
          trendScore: Math.round(Number(found.components?.trend_score ?? 50)),
          courseDensity: Math.round(Number(found.components?.course_density_score ?? 45)),
          weatherWeight: Math.round(Number(found.components?.weather_inflow_weight ?? 40)),
          coursesCount: Number(found.active_courses_count ?? 0),
          slotCapacity: Number(found.active_capacity_sum ?? 0),
        };
      }
    }

    return {
      score: 48,
      scoreExact: '48.0',
      level: '보통',
      closed: false,
      trendScore: 50,
      courseDensity: 45,
      weatherWeight: 45,
      coursesCount: 4,
      slotCapacity: 110,
    };
  }

  function getFacilityLiveStatus(center) {
    const dci = getHourCongestion(center, 12); // Representative midday snapshot (12:00 KST)
    if (dci.closed) {
      return { code: 'closed', label: '임시휴관', color: '#DC2626', bg: '#FEE2E2', score: 0, note: '수질점검 임시휴관 (PK 15059528)' };
    }
    if (state.scenario === 'weather' && center.isOutdoor) {
      return { code: 'warn', label: '우천주의', color: '#D97706', bg: '#FEF3DC', score: dci.score, note: '강수·PM2.5 야외 자제 · Plan B 권장' };
    }
    if (dci.score >= 68) {
      return { code: 'warn', label: '주의', color: '#D97706', bg: '#FEF3DC', score: dci.score, note: '실내 유입 증가 · 비피크 권장' };
    }
    if (dci.score >= 48) {
      return { code: 'mid', label: '보통', color: '#0095D9', bg: '#E6F4FB', score: dci.score, note: '정상 운영 · 쾌적 이용 가능' };
    }
    return { code: 'good', label: '원활', color: '#10B981', bg: '#DCFCE7', score: dci.score, note: '지금 방문 최적 골든타임' };
  }

  /* =========================================================================
     VIEW 1 Renderer: Dashboard, Map, Facility Drawer, Notices
     ========================================================================= */
  function renderDashboard() {
    const profile = SCENARIO_PROFILES[state.scenario];

    // 1. Hero Verdict Banner
    const hero = document.getElementById('hero-verdict');
    hero.className = `hero-verdict status-${state.scenario}`;
    document.getElementById('hero-chip').textContent = profile.chip;
    document.getElementById('hero-headline').textContent = profile.headline;
    document.getElementById('hero-subtext').textContent = profile.subtext;

    const ctaBtn = document.getElementById('hero-cta-btn');
    ctaBtn.textContent = profile.ctaText;
    ctaBtn.onclick = () => switchTab(profile.ctaTab);

    document.getElementById('hero-weather-pills').innerHTML = profile.weather
      .map(
        (w) => `
        <div class="weather-pill">
          <span class="weather-pill-label">${escHtml(w.label)}</span>
          <strong class="weather-pill-val tabular">${escHtml(w.value)}</strong>
        </div>`
      )
      .join('');

    const planbDot = document.getElementById('planb-alert-dot');
    planbDot.classList.toggle('hidden', state.scenario === 'normal');

    renderMapPins();
    renderFacilityDrawer();

    // 4. KPI Mini-Strip (Verified Real Harvest Numbers!)
    const activeNotices = getEffectiveNotices();
    const alertCount = activeNotices.filter((n) => n.severity === 'critical' || n.severity === 'warning').length;
    const activeCoursesTotal = state.data.coursesMeta.active_unique_courses || state.data.courses.length;
    const totalVideos = state.data.videosMeta.total_harvested_videos || state.data.videos.length;

    document.getElementById('dashboard-kpi-strip').innerHTML = [
      { label: '연계 공공 거점', value: `${state.data.centers.length}개소`, sub: '송파4 · 분당 · 일산' },
      { label: '실측 활성 강좌', value: `${activeCoursesTotal.toLocaleString('ko-KR')}건`, sub: `핵심 ${state.data.courses.length}건 큐레이션` },
      { label: 'AI 주의·휴관 공지', value: `${alertCount}건`, sub: state.scenario === 'normal' ? '실시간 5 API 감시' : 'Plan B 자동대응' },
      { label: '온라인 강습 홈트', value: `${totalVideos}편`, sub: 'PK 15119388 연계' },
    ]
      .map(
        (k) => `
        <div class="kpi-mini-card">
          <div class="kpi-mini-label">${escHtml(k.label)}</div>
          <div class="kpi-mini-val tabular">${escHtml(k.value)}</div>
          <div class="kpi-mini-sub">${escHtml(k.sub)}</div>
        </div>`
      )
      .join('');

    renderNotices();
  }

  function renderMapPins() {
    const layer = document.getElementById('map-pins-layer');
    if (!layer) return;
    const activeId = state.mapSelectedCenterId || (state.data.centers[0] && state.data.centers[0].id);

    layer.innerHTML = state.data.centers
      .map((c) => {
        const st = getFacilityLiveStatus(c);
        const isSelected = c.id === activeId;
        const isDimmed = state.selectedCenterId !== 'all' && state.selectedCenterId !== c.id;
        const pinTitle = c.shortName || c.name;
        const labelW = 166;
        const rx = c.mapX - labelW / 2;
        const ry = c.mapY - 22;

        return `
          <g class="map-pin-group ${isSelected ? 'selected' : ''}" data-center-id="${escHtml(c.id)}" opacity="${isDimmed ? 0.45 : 1}" role="button" tabindex="0" aria-label="${escHtml(c.name)} 상태 ${escHtml(st.label)}">
            <rect class="pin-card-rect" x="${rx}" y="${ry}" width="${labelW}" height="42" rx="10"
              fill="${isSelected ? '#003366' : '#FFFFFF'}"
              stroke="${isSelected ? '#0095D9' : st.color}"
              stroke-width="${isSelected ? 2.6 : 1.8}"
              filter="url(#pinShadow)"/>
            <circle cx="${rx + 15}" cy="${ry + 21}" r="6" fill="${st.color}"/>
            <text x="${rx + 27}" y="${ry + 18}" font-size="11.5" font-weight="800" fill="${isSelected ? '#FFFFFF' : '#0F172A'}">${escHtml(pinTitle)}</text>
            <text x="${rx + 27}" y="${ry + 33}" font-size="10" font-weight="700" fill="${isSelected ? '#BAE6FD' : '#475569'}">${st.closed ? '임시휴관 · 0' : `예상혼잡 ${st.score} · ${st.label}`}</text>
          </g>`;
      })
      .join('');

    layer.querySelectorAll('.map-pin-group').forEach((g) => {
      g.addEventListener('click', () => {
        state.mapSelectedCenterId = g.getAttribute('data-center-id');
        renderMapPins();
        renderFacilityDrawer();
      });
    });
  }

  function renderFacilityDrawer() {
    const drawer = document.getElementById('facility-detail-drawer');
    const center = getCenterById(state.mapSelectedCenterId);
    if (!drawer || !center) return;

    const st = getFacilityLiveStatus(center);
    const activeCount =
      center.summaryStats.active_courses_2026 ||
      center.summaryStats.active_courses ||
      state.data.courses.filter((c) => c.centerKey === center._key).length;
    const pillClass = st.code === 'closed' ? 'pill-red' : st.code === 'warn' ? 'pill-orange' : st.code === 'mid' ? 'pill-cyan' : 'pill-green';

    drawer.innerHTML = `
      <div class="drawer-top">
        <div>
          <div class="drawer-title-row">
            <h4 class="drawer-title">${escHtml(center.name)}</h4>
            <span class="${pillClass}">${escHtml(st.label)}</span>
            <span class="pill-navy">${escHtml(center.regionFull || center.region)} · ${escHtml(center.typeLabel)}</span>
          </div>
          <p class="drawer-addr">${escHtml(center.address)} · ☎ ${escHtml(center.phone || '02-2180-3772')} · PK <code>${escHtml(center.datasetPks.slice(0, 2).join(', '))}</code></p>
        </div>
        <div class="drawer-actions">
          <button type="button" class="btn-outline-cyan btn-sm" id="drawer-btn-courses">이 거점 강좌 매칭 →</button>
          ${st.code === 'closed' || st.code === 'warn' ? `<button type="button" class="btn-primary btn-sm" id="drawer-btn-planb">Plan B 전환</button>` : ''}
        </div>
      </div>
      <div class="drawer-metrics">
        <div class="drawer-metric-box">
          <span>현재 예상혼잡 지수</span>
          <strong class="tabular">${st.closed ? '휴관 (0)' : `${st.score} / 100 (${st.label})`}</strong>
        </div>
        <div class="drawer-metric-box">
          <span>운영 시간</span>
          <strong>${escHtml(center.hours.split('/')[0].trim())}</strong>
        </div>
        <div class="drawer-metric-box">
          <span>실측 활성 프로그램</span>
          <strong class="tabular">${Number(activeCount).toLocaleString('ko-KR')}개 강좌</strong>
        </div>
        <div class="drawer-metric-box">
          <span>AI 현장 판정</span>
          <strong>${escHtml(st.note)}</strong>
        </div>
      </div>
      <div class="drawer-bottom">
        <div class="sports-tags">
          ${center.sports.slice(0, 8).map((s) => `<span class="sport-tag">${escHtml(s)}</span>`).join('')}
        </div>
      </div>`;

    const btnCourses = document.getElementById('drawer-btn-courses');
    if (btnCourses) {
      btnCourses.onclick = () => {
        state.coach.center = center.id;
        document.getElementById('coach-center').value = center.id;
        switchTab('ai-coach');
        renderAiCoach();
      };
    }
    const btnPlanB = document.getElementById('drawer-btn-planb');
    if (btnPlanB) btnPlanB.onclick = () => switchTab('plan-b');
  }

  function getEffectiveNotices() {
    const scKey = SCENARIO_TO_DATA_KEY[state.scenario] || 'normal';
    const triggered = state.data.notices.filter((n) => n.scenarioMode === scKey && scKey !== 'normal');
    const always = state.data.notices.filter((n) => n.scenarioMode === 'always');

    // Interleave centers so the multi-center 5 Open API coverage is immediately visible
    const byCenter = new Map();
    for (const n of always) {
      const k = n.centerKey || 'other';
      if (!byCenter.has(k)) byCenter.set(k, []);
      byCenter.get(k).push(n);
    }
    const interleaved = [];
    let added = true;
    while (added) {
      added = false;
      for (const bucket of byCenter.values()) {
        if (bucket.length > 0) {
          interleaved.push(bucket.shift());
          added = true;
        }
      }
    }
    return [...triggered, ...interleaved];
  }

  function renderNotices() {
    const container = document.getElementById('notice-feed-list');
    if (!container) return;

    let list = getEffectiveNotices();
    if (state.selectedCenterId !== 'all') {
      const selCenter = getCenterById(state.selectedCenterId);
      if (selCenter) {
        const filtered = list.filter((n) => n.centerKey === selCenter._key || n.scenarioMode !== 'always');
        if (filtered.length > 0) list = filtered;
      }
    }
    if (state.noticeCategory !== 'all') {
      list = list.filter((n) => n.category.includes(state.noticeCategory));
    }

    if (list.length === 0) {
      container.innerHTML = `<div class="notice-item"><p class="notice-summary">선택한 필터 조건에 해당하는 공지사항이 없습니다.</p></div>`;
      return;
    }

    container.innerHTML = list
      .slice(0, 8)
      .map((n) => {
        const sevPill =
          n.severity === 'critical'
            ? '<span class="pill-red">긴급 · 휴관점검</span>'
            : n.severity === 'warning'
              ? '<span class="pill-orange">주의 · 통제</span>'
              : '<span class="pill-cyan">안내 · 혜택</span>';
        const ctaLabel = n.planBTrigger ? 'Plan B 전환' : n.category.includes('접수') || n.category.includes('할인') ? '맞춤 강좌 보기' : '혼잡도 확인';
        const ctaTarget = n.planBTrigger ? 'plan-b' : n.category.includes('접수') || n.category.includes('할인') ? 'ai-coach' : 'heatmap';

        return `
          <article class="notice-item sev-${escHtml(n.severity)}">
            <div class="notice-item-top">
              <div class="notice-badges">
                ${sevPill}
                <span class="pill-navy">${escHtml(n.centerName)}</span>
                <span class="pk-code">PK ${escHtml(n.sourcePk)}</span>
              </div>
              <span class="notice-meta">${escHtml(n.date)}</span>
            </div>
            <h4 class="notice-title">${escHtml(n.title)}</h4>
            <p class="notice-summary">${escHtml(n.summary)}</p>
            <div class="notice-footer">
              <span class="notice-action-text">💡 ${escHtml(n.action)}</span>
              <button type="button" class="btn-notice-act" data-jump-tab="${ctaTarget}">${ctaLabel} →</button>
            </div>
          </article>`;
      })
      .join('');

    container.querySelectorAll('.btn-notice-act').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-jump-tab')));
    });
  }

  /* =========================================================================
     VIEW 2 Renderer: Demand Congestion Heatmap & Monthly Utilization Trend
     ========================================================================= */
  function renderHeatmapView() {
    const table = document.getElementById('heatmap-table');
    if (!table || state.data.centers.length === 0) return;

    const centersToRender =
      state.selectedCenterId === 'all'
        ? state.data.centers
        : state.data.centers.filter((c) => c.id === state.selectedCenterId);

    if (!state.selectedHeatmapCell || !centersToRender.some((c) => c.id === state.selectedHeatmapCell.centerId)) {
      state.selectedHeatmapCell = { centerId: centersToRender[0].id, hour: 19 };
    }

    const headRow = `
      <thead>
        <tr>
          <th class="hm-row-header">공공 스포츠시설 (권역)</th>
          ${HOURS.map((h) => `<th>${String(h).padStart(2, '0')}시</th>`).join('')}
        </tr>
      </thead>`;

    const bodyRows = centersToRender
      .map((c) => {
        const cells = HOURS.map((h) => {
          const info = getHourCongestion(c, h);
          let cls = 'hm-low';
          if (info.closed) cls = 'hm-closed';
          else if (info.score >= 80) cls = 'hm-peak';
          else if (info.score >= 65) cls = 'hm-high';
          else if (info.score >= 40) cls = 'hm-mid';

          const isSelected =
            state.selectedHeatmapCell &&
            state.selectedHeatmapCell.centerId === c.id &&
            state.selectedHeatmapCell.hour === h;

          return `<td class="hm-cell ${cls} ${isSelected ? 'selected' : ''}" data-center-id="${escHtml(c.id)}" data-hour="${h}" title="${escHtml(c.name)} ${h}:00 예상혼잡 ${info.closed ? '휴관' : info.scoreExact}">${info.closed ? '휴관' : info.score}</td>`;
        }).join('');

        return `
          <tr>
            <th class="hm-row-header">
              <strong>${escHtml(c.name)}</strong>
              <span style="display:block;font-size:0.69rem;color:#64748B;font-weight:600;">${escHtml(c.region)} · ${escHtml(c.typeLabel)}</span>
            </th>
            ${cells}
          </tr>`;
      })
      .join('');

    table.innerHTML = `${headRow}<tbody>${bodyRows}</tbody>`;

    table.querySelectorAll('.hm-cell').forEach((cell) => {
      cell.addEventListener('click', () => {
        state.selectedHeatmapCell = {
          centerId: cell.getAttribute('data-center-id'),
          hour: Number(cell.getAttribute('data-hour')),
        };
        renderHeatmapView();
      });
    });

    renderHeatmapInspector();
    renderMonthlyTrendSvg();
    renderGoldenTimes();
  }

  function renderHeatmapInspector() {
    const box = document.getElementById('heatmap-cell-inspector');
    if (!box || !state.selectedHeatmapCell) return;
    const center = getCenterById(state.selectedHeatmapCell.centerId);
    if (!center) return;
    const hour = state.selectedHeatmapCell.hour;
    const info = getHourCongestion(center, hour);
    const hourLabel = `${String(hour).padStart(2, '0')}:00 ~ ${String(hour + 1).padStart(2, '0')}:00`;

    box.innerHTML = `
      <div class="inspector-left">
        <span class="pill-navy">선택 시간대 DCI 분해</span>
        <strong>${escHtml(center.name)} · ${hourLabel}</strong>
        <span class="${info.closed ? 'pill-red' : info.score >= 80 ? 'pill-red' : info.score >= 65 ? 'pill-orange' : info.score >= 40 ? 'pill-cyan' : 'pill-green'}">
          ${info.closed ? '임시 휴관' : `예상혼잡 ${info.scoreExact}점 (${info.level})`}
        </span>
      </div>
      <div class="inspector-bars tabular">
        <span>① 월·일 이용추세(45%): <strong>${info.trendScore}</strong></span>
        <span>② 강좌정원 밀집(40%): <strong>${info.courseDensity}</strong> (${info.coursesCount}강좌 · 정원 ${info.slotCapacity.toLocaleString('ko-KR')}명)</span>
        <span>③ 기상유입 가중(15%): <strong>${info.weatherWeight}</strong></span>
      </div>`;
  }

  function renderMonthlyTrendSvg() {
    const wrap = document.getElementById('monthly-trend-chart');
    if (!wrap) return;

    const util = state.data.utilization;
    const mArr = (util && util.monthly_series) || [];
    const months = mArr.length === 12 ? mArr.map((r) => r.label) : ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월'];

    const normalizeToIndex = (vals, ceiling = 94) => {
      const max = Math.max(...vals, 1);
      return vals.map((v) => Math.round((v / max) * ceiling));
    };

    const indoorSeries = mArr.length === 12 ? normalizeToIndex(mArr.map((r) => Number(r.olympic_sports || 0)), 95) : [82, 79, 86, 88, 91, 93, 96, 98, 90, 87, 85, 81];
    const tennisSeries = mArr.length === 12 ? normalizeToIndex(mArr.map((r) => Number(r.olympic_tennis || 0)), 94) : [38, 42, 95, 86, 94, 88, 62, 58, 34, 92, 74, 44];
    const gyeonggiSeries = mArr.length === 12 ? normalizeToIndex(mArr.map((r) => Number(r.bundang || 0) + Number(r.ilsan || 0)), 79) : [74, 72, 80, 84, 86, 89, 91, 92, 85, 83, 80, 76];

    const W = 680;
    const H = 166;
    const padL = 36;
    const padR = 16;
    const padT = 14;
    const padB = 24;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const toPts = (arr) =>
      arr.map((v, i) => [
        padL + (plotW * i) / 11,
        padT + plotH - (Math.min(100, Math.max(0, v)) / 100) * plotH,
      ]);
    const ptsToPath = (pts) => pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');

    const pIndoor = toPts(indoorSeries);
    const pTennis = toPts(tennisSeries);
    const pGyeonggi = toPts(gyeonggiSeries);
    const areaPath = `${ptsToPath(pIndoor)} L${pIndoor[11][0].toFixed(1)},${(padT + plotH).toFixed(1)} L${pIndoor[0][0].toFixed(1)},${(padT + plotH).toFixed(1)} Z`;

    const septPt = pTennis[8];

    wrap.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" width="100%" height="166" role="img" aria-label="12개월 공공 스포츠시설 이용 추세 차트 (테니스장 15133891 실측 반영)">
        <defs>
          <linearGradient id="areaNavy" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#003366" stop-opacity="0.14"/>
            <stop offset="100%" stop-color="#003366" stop-opacity="0.01"/>
          </linearGradient>
        </defs>
        ${[0, 25, 50, 75, 100]
          .map((tick) => {
            const y = padT + plotH - (tick / 100) * plotH;
            return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#E2E8F0" stroke-dasharray="3 3"/>
                    <text x="${padL - 7}" y="${y + 4}" text-anchor="end" font-size="9.5" fill="#64748B">${tick}</text>`;
          })
          .join('')}
        ${months
          .map((m, i) => {
            const x = padL + (plotW * i) / 11;
            return `<text x="${x}" y="${H - 6}" text-anchor="middle" font-size="10" font-weight="700" fill="#475569">${m}</text>`;
          })
          .join('')}
        <path d="${areaPath}" fill="url(#areaNavy)"/>
        <path d="${ptsToPath(pIndoor)}" fill="none" stroke="#003366" stroke-width="2.5" stroke-linejoin="round"/>
        <path d="${ptsToPath(pTennis)}" fill="none" stroke="#0095D9" stroke-width="2.5" stroke-linejoin="round"/>
        <path d="${ptsToPath(pGyeonggi)}" fill="none" stroke="#F39800" stroke-width="2.1" stroke-dasharray="5 3" stroke-linejoin="round"/>
        ${pIndoor.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="2.8" fill="#003366"/>`).join('')}
        ${pTennis.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="3" fill="#0095D9"/>`).join('')}
        <g transform="translate(${Math.min(W - 210, septPt[0] - 85)}, ${Math.min(H - 52, septPt[1] + 6)})">
          <rect width="198" height="20" rx="5" fill="#FEF3DC" stroke="#F39800" stroke-width="1"/>
          <text x="99" y="13.5" text-anchor="middle" font-size="9.5" font-weight="800" fill="#9A3412">15133891 실측: 강수기 -67.6% 급감</text>
        </g>
      </svg>`;
  }

  function renderGoldenTimes() {
    const listEl = document.getElementById('golden-time-list');
    if (!listEl) return;

    const scKey = SCENARIO_TO_DATA_KEY[state.scenario] || 'normal';
    const util = state.data.utilization;
    const precomputed = (util && util.golden_times && util.golden_times[scKey]) || [];

    const top3 = precomputed.slice(0, 3);
    listEl.innerHTML = top3
      .map(
        (g, idx) => `
        <div class="golden-item">
          <span class="golden-rank">${idx + 1}</span>
          <div class="golden-info">
            <strong>${escHtml(g.center_name)} · ${escHtml(g.time_range)}</strong>
            <span>예상혼잡 ${Number(g.dci_score).toFixed(1)}점 (${escHtml(g.level)}) · ${escHtml(g.region)} 권역</span>
          </div>
          <button type="button" class="btn-outline-cyan btn-sm" data-golden-center="${escHtml(g.center_id)}">강좌 보기</button>
        </div>`
      )
      .join('');

    listEl.querySelectorAll('[data-golden-center]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.getAttribute('data-golden-center');
        state.coach.center = cid;
        document.getElementById('coach-center').value = cid;
        switchTab('ai-coach');
        renderAiCoach();
      });
    });
  }

  /* =========================================================================
     VIEW 3 Renderer: AI 국민체력100 강좌 매칭 & 주간 5일 루틴 코치
     ========================================================================= */
  function applyNaturalLanguageQuery(query) {
    const q = (query || '').trim();
    if (!q) return;

    if (q.includes('시니어') || q.includes('어르신') || q.includes('무릎') || q.includes('60')) {
      state.coach.age = 'senior';
      state.coach.grade = '시니어';
      state.coach.goal = '근력·재활';
      state.coach.time = 'morning';
    } else if (q.includes('어린이') || q.includes('초등') || q.includes('키즈') || q.includes('방과후')) {
      state.coach.age = 'kids';
      state.coach.grade = '참가';
      state.coach.goal = '어린이체능';
      state.coach.time = 'afternoon';
    } else if (q.includes('직장인') || q.includes('퇴근') || q.includes('저녁')) {
      state.coach.age = '2030';
      state.coach.time = 'evening';
    }

    if (q.includes('1등급')) state.coach.grade = '1등급';
    else if (q.includes('2등급')) state.coach.grade = '2등급';
    else if (q.includes('3등급')) state.coach.grade = '3등급';

    if (q.includes('수영') || q.includes('아쿠아')) state.coach.goal = '수영입문';
    else if (q.includes('재활') || q.includes('근력') || q.includes('요가')) state.coach.goal = '근력·재활';
    else if (q.includes('다이어트') || q.includes('감량')) state.coach.goal = '체중감량';
    else if (q.includes('심폐') || q.includes('테니스')) state.coach.goal = '심폐지구력';

    const wonMatch = q.match(/(\d+)\s*만/);
    if (wonMatch) {
      state.coach.budget = Math.min(180000, Math.max(40000, Number(wonMatch[1]) * 10000));
    }

    if (q.includes('분당')) {
      state.coach.center = 'bundang';
    } else if (q.includes('일산')) {
      state.coach.center = 'ilsan';
    } else if (q.includes('송파') || q.includes('올림픽')) {
      state.coach.center = 'all';
    }

    syncCoachFormInputs();
  }

  function syncCoachFormInputs() {
    document.getElementById('coach-age').value = state.coach.age;
    document.getElementById('coach-grade').value = state.coach.grade;
    document.getElementById('coach-goal').value = state.coach.goal;
    document.getElementById('coach-time').value = state.coach.time;
    document.getElementById('coach-center').value = state.coach.center;
    document.getElementById('coach-budget').value = String(state.coach.budget);
    document.getElementById('coach-budget-val').textContent = `${state.coach.budget.toLocaleString('ko-KR')}원 이하`;
  }

  function isKidsOnlyCourse(course) {
    const text = `${course.name} ${course.category} ${course.target} ${course.level}`.toLowerCase();
    return /(어린이|초등|학년|유아|키즈|청소년|주니어|유소년)/.test(text);
  }

  function scoreCourse(course) {
    let score = 40;
    const text = `${course.name} ${course.category} ${course.target} ${course.level} ${course.centerName}`.toLowerCase();
    const q = (state.coach.query || '').toLowerCase();
    const isKidsCourse = isKidsOnlyCourse(course);

    // 0. Age-group strict guard
    if (state.coach.age !== 'kids' && isKidsCourse) score -= 50;
    if (state.coach.age === 'kids' && isKidsCourse) score += 24;
    if (state.coach.age === 'senior' && (course.gradeTags.includes('시니어') || text.includes('아쿠아') || text.includes('요가') || text.includes('실버'))) {
      score += 14;
    }

    // 1. Exact Fitness100 Tag Match (+16)
    if (course.gradeTags.includes(state.coach.grade)) score += 16;

    // 2. Exact Goal Match from data-builder goals array (+16)
    if (course.goals.includes(state.coach.goal)) score += 16;

    // 3. Budget fit (strict adherence when user sets budget ceiling)
    if (course.fee <= state.coach.budget) {
      const marginBonus = course.fee <= state.coach.budget * 0.85 ? 2 : 0;
      score += 12 + marginBonus;
    } else if (course.fee <= state.coach.budget + 15000) {
      score -= 8;
    } else {
      score -= 22;
    }

    // 4. Center / region fit (+11)
    if (state.coach.center !== 'all') {
      if (course.centerKey === state.coach.center) score += 13;
      else score -= 12;
    } else if (q.includes('송파') && course.region.includes('송파')) {
      score += 6;
    }

    // 5. Time window strict alignment (+20 or penalty)
    if (state.coach.time === 'morning') {
      score += course.startHour < 12 ? 20 : -12;
    } else if (state.coach.time === 'afternoon') {
      score += course.startHour >= 12 && course.startHour < 18 ? 20 : -12;
    } else if (state.coach.time === 'evening') {
      score += course.startHour >= 18 ? 22 : -15;
    } else {
      score += 6;
    }

    // 6. Natural language direct sport category & keyword boost
    if (q) {
      const catLower = (course.category || '').toLowerCase();
      let kwHits = 0;
      for (const token of ['수영', '아쿠아', '필라테스', '요가', '헬스', '테니스', '배드민턴', '탁구', '축구', '분당', '일산']) {
        if (q.includes(token)) {
          if (catLower.includes(token)) kwHits += 2;
          else if (text.includes(token)) kwHits += 1;
        }
      }
      score += Math.min(16, kwHits * 6);
    }

    // Small deterministic tie-breaker for distinct match % display
    if (course.diffStatus === '정원확대') score += 2;
    else if (course.diffStatus === '신규개설') score += 1;
    if (course.capacity >= 30) score += 1;

    // Live closure penalty
    if (state.scenario === 'closure' && course.centerKey === 'olympic_pool') {
      score -= 22;
    }

    return Math.max(52, Math.min(97, Math.round(score)));
  }

  function buildPrescriptionReason(course) {
    const budgetDiff = state.coach.budget - course.fee;
    const budgetNote = budgetDiff >= 0 ? `월 예산 대비 ${budgetDiff.toLocaleString('ko-KR')}원 절감` : '예산 인접 우수 강좌';
    const timeNote =
      course.startHour >= 18
        ? '퇴근 후 저녁 시간대'
        : course.startHour < 12
          ? '활력 충전 오전 시간대'
          : '여유로운 오후 시간대';
    const diffNote = course.diffDetail ? ` (${course.diffDetail})` : '';
    const gradeFocus = {
      '1등급': '고강도 심폐·근지구력 유지',
      '2등급': '유산소·근력 밸런스 강화',
      '3등급': '기초체력·심폐 보강 및 주3회 습관 형성',
      참가: '저부담 입문 및 자세 안정화',
      시니어: '관절 부담 최소화 및 유연성·균형 강화',
    }[state.coach.grade] || '규칙적 유산소·근력 균형';

    return `${state.coach.grade} 처방(${gradeFocus})에 최적화된 ${course.category}·${course.level} 강좌입니다. ${timeNote}(${course.days} ${course.timeRange}) 운영 및 ${budgetNote} 조건을 충족합니다.${diffNote}`;
  }

  function renderAiCoach() {
    if (state.data.courses.length === 0) return;

    // Exclude kids-only courses (어린이·초등·학년·유아·키즈·청소년) when matching adults/seniors
    const eligibleCourses =
      state.coach.age === 'kids'
        ? state.data.courses
        : state.data.courses.filter((c) => !isKidsOnlyCourse(c));

    const pool = eligibleCourses.length >= 6 ? eligibleCourses : state.data.courses;

    const scored = pool
      .map((c) => ({ ...c, matchScore: scoreCourse(c) }))
      .sort((a, b) => b.matchScore - a.matchScore);

    const top3 = scored.slice(0, 3);
    const backups = scored.slice(3, 6);

    const activeTotal = state.data.coursesMeta.active_unique_courses || state.data.courses.length;
    const centerLabel = state.coach.center === 'all' ? '수도권 5대 거점 전체' : (getCenterById(state.coach.center)?.name || '선택 거점');
    document.getElementById('ai-rag-summary').innerHTML = `
      <div>
        <h3>AI 국민체력100 RAG 처방 분석 완료 — 실측 ${activeTotal.toLocaleString('ko-KR')}건 중 정선 ${state.data.courses.length}건 교차 매칭</h3>
        <p>
          <strong>${escHtml(state.coach.grade)} · ${escHtml(state.coach.goal)} · 월 ${state.coach.budget.toLocaleString('ko-KR')}원 이하 · ${escHtml(centerLabel)}</strong> 조건 기준 TOP 3 강좌와 주간 5일 루틴을 생성했습니다.
        </p>
      </div>
      <span class="pill-live" style="background:rgba(255,255,255,0.18);color:#fff;border-color:rgba(255,255,255,0.35);">최고 일치율 ${top3[0]?.matchScore || 96}%</span>`;

    document.getElementById('matched-courses-grid').innerHTML = top3
      .map((c, idx) => {
        const alt = backups[idx] || backups[0];
        const badgeText = c.diffStatus && c.diffStatus !== '변동없음' ? c.diffStatus : `마감위험 ${c.closingRisk}`;
        const diffCls =
          badgeText.includes('마감') || badgeText.includes('높음')
            ? 'pill-orange'
            : badgeText.includes('신규')
              ? 'pill-cyan'
              : badgeText.includes('확대') || badgeText.includes('인하')
                ? 'pill-green'
                : 'pill-navy';
        return `
          <article class="course-card ${idx === 0 ? 'rank-1' : ''}">
            <div class="course-card-top">
              <span class="match-pct">${idx + 1}순위 · ${c.matchScore}% 일치</span>
              <span class="${diffCls}">${escHtml(badgeText)}</span>
            </div>
            <div class="course-center-tag">${escHtml(c.centerName)} · ${escHtml(c.category)}</div>
            <h4 class="course-name">${escHtml(c.name)}</h4>
            <div class="course-facts">
              <div class="course-fact"><span>요일·시간</span><strong>${escHtml(c.days)} ${escHtml(c.timeRange)}</strong></div>
              <div class="course-fact"><span>월 수강료</span><strong class="fee-num">${formatKRW(c.fee)}</strong></div>
              <div class="course-fact"><span>정원 · 난이도</span><strong>${c.capacity}명 · ${escHtml(c.level)}</strong></div>
              <div class="course-fact"><span>실측 데이터 출처</span><strong>PK ${escHtml(c.sourcePk)} (${escHtml(c.updateCycle)})</strong></div>
            </div>
            <div class="course-rag-reason">
              <strong>국민체력100 처방 근거:</strong> ${escHtml(buildPrescriptionReason(c))}
            </div>
            ${
              alt
                ? `<div class="course-alt-note"><strong>마감 시 AI 대안:</strong> ${escHtml(alt.centerName)} · ${escHtml(alt.name)} (${formatKRW(alt.fee)})</div>`
                : ''
            }
          </article>`;
      })
      .join('');

    const mainCourse = top3[0];
    const altCourse = top3[1] || top3[0];
    const homeVid = state.data.videos.find((v) => v.planBSlot === 'main') || state.data.videos[0] || { title: '필라테스 20분', durationMin: 20 };
    const coolVid = state.data.videos.find((v) => v.planBSlot === 'cooldown') || state.data.videos[1] || { title: '헬스테라피 이완', durationMin: 15 };

    const routineDays = [
      { day: '월요일', type: '거점 강좌', cls: 'day-center', badge: 'pill-navy', title: mainCourse.name, meta: `${mainCourse.centerName} · ${mainCourse.timeRange}` },
      { day: '화요일', type: 'Plan B 홈트', cls: 'day-home', badge: 'pill-cyan', title: homeVid.title, meta: `온라인 강습 PK 15119388 · ${homeVid.durationMin}분` },
      { day: '수요일', type: '거점 강좌', cls: 'day-center', badge: 'pill-navy', title: mainCourse.name, meta: `${mainCourse.centerName} · ${mainCourse.timeRange}` },
      { day: '목요일', type: '회복·유연성', cls: 'day-rest', badge: 'pill-green', title: coolVid.title, meta: `관절 회복 스트레칭 · ${coolVid.durationMin}분` },
      { day: '금요일', type: '거점 강좌', cls: 'day-center', badge: 'pill-navy', title: altCourse.name, meta: `${altCourse.centerName} · 주말 전 체력 보강` },
    ];

    document.getElementById('weekly-routine-grid').innerHTML = routineDays
      .map(
        (d) => `
        <div class="routine-day-card ${d.cls}">
          <div class="routine-day-head">
            <span class="routine-day-name">${d.day}</span>
            <span class="routine-day-type ${d.badge}">${d.type}</span>
          </div>
          <div class="routine-day-title">${escHtml(d.title)}</div>
          <div class="routine-day-meta">${escHtml(d.meta)}</div>
        </div>`
      )
      .join('');
  }

  /* =========================================================================
     VIEW 4 Renderer: Plan B 30-Minute Alternative Home Training + Timer
     ========================================================================= */
  function getActiveRoutineTemplate() {
    const list = state.data.routines30 || [];
    if (state.seniorMode) {
      return list.find((r) => r.id === 'PLANB-SENIOR' || String(r.trigger).includes('senior')) || list[0];
    }
    if (state.scenario === 'closure') {
      return list.find((r) => r.id === 'PLANB-POOL-CLOSURE' || r.trigger === 'pool_maintenance') || list[0];
    }
    return list.find((r) => r.id === 'PLANB-WEATHER' || r.trigger === 'rain_dust') || list[0];
  }

  function getPlanBSteps() {
    const routine = getActiveRoutineTemplate();
    const userOverrideVideo = state.data.videos.find((v) => v.id === state.planB.selectedVideoId);

    if (routine && Array.isArray(routine.steps) && routine.steps.length === 3) {
      return routine.steps.map((st, idx) => {
        const matchedVid =
          (idx === 1 && userOverrideVideo) ||
          state.data.videos.find((v) => v.id === st.video_id) ||
          state.data.videos[idx] ||
          state.data.videos[0];
        return {
          idx,
          label: `STEP ${idx + 1} · ${st.phase} (${st.duration_min}분)`,
          durationSec: Number(st.duration_min || (idx === 1 ? 20 : 5)) * 60,
          title: `[KSPO&CO] ${matchedVid ? matchedVid.title : st.phase}`,
          desc: `${st.coach_tip}${matchedVid ? ` · 조회수 ${matchedVid.views.toLocaleString('ko-KR')}회` : ''}`,
          video: matchedVid || { url: 'https://www.data.go.kr/data/15119388/fileData.do' },
        };
      });
    }

    const fallbackVid = userOverrideVideo || state.data.videos[0] || { title: '매트 필라테스', durationMin: 20, url: 'https://www.data.go.kr/data/15119388/fileData.do' };
    return [
      { idx: 0, label: 'STEP 1 · 워밍업 (5분)', durationSec: 300, title: '관절 가동성 동적 스트레칭', desc: '심박수 100~115bpm 워밍업', video: fallbackVid },
      { idx: 1, label: 'STEP 2 · 메인 강습 (20분)', durationSec: 1200, title: `[KSPO&CO] ${fallbackVid.title}`, desc: '공식 온라인 강습 동영상 기반 메인 루틴', video: fallbackVid },
      { idx: 2, label: 'STEP 3 · 쿨다운 (5분)', durationSec: 300, title: '호흡 이완 & 하체 스트레칭', desc: '운동 후 피로 회복 쿨다운', video: fallbackVid },
    ];
  }

  function renderPlanBView() {
    const banner = document.getElementById('planb-trigger-banner');
    const routine = getActiveRoutineTemplate();
    const kcalTxt = routine && routine.kcal_est ? ` · 예상 소모 ${routine.kcal_est} kcal` : '';

    if (state.scenario === 'weather') {
      banner.className = 'planb-trigger-banner mode-alert';
      banner.innerHTML = `
        <div>
          <strong>🚨 우천(85%) · 초미세먼지 매우나쁨(89㎍/㎥) 자동 감지 — Plan B 30분 대체 운동 활성화${kcalTxt}</strong>
          <div style="font-size:0.82rem;opacity:0.94;margin-top:2px;">야외 테니스장·축구장 대신 실내 거점 종목 또는 기관 온라인 강습 동영상(PK 15119388 · 실측 56편)으로 운동 습관을 지켜드립니다.</div>
        </div>
        <span class="pill-live" style="background:#fff;color:#9A3412;border:none;">운동 이탈 방어 ON</span>`;
    } else if (state.scenario === 'closure') {
      banner.className = 'planb-trigger-banner mode-closure';
      banner.innerHTML = `
        <div>
          <strong>🚫 올림픽수영장 수질점검 임시 휴관 자동 감지 — 수영 대체 30분 홈트·실내 종목 전환 완료${kcalTxt}</strong>
          <div style="font-size:0.82rem;opacity:0.94;margin-top:2px;">PK 15059528 실시간 공지 연동으로 휴관을 사전 인지하고, 어깨·코어 지상 보강 루틴과 인근 정상 거점을 즉시 제안합니다.</div>
        </div>
        <span class="pill-live" style="background:#fff;color:#991B1B;border:none;">휴관 자동대응 ON</span>`;
    } else {
      banner.className = 'planb-trigger-banner mode-normal';
      banner.innerHTML = `
        <div>
          <strong>💡 상시 Plan B 30분 대체 홈트 코치 (우천·미세먼지·휴관·피크 혼잡 즉시 대응${kcalTxt})</strong>
          <div style="font-size:0.82rem;color:#334155;margin-top:2px;">상단 <strong>상황 시뮬레이터</strong>에서 '우천·미세먼지 나쁨' 또는 '수영장 수질점검 휴관'을 선택해 자동 전환을 테스트해 보세요.</div>
        </div>
        <button type="button" class="btn-outline-cyan btn-sm" id="btn-sim-weather-quick">우천 Plan B 시뮬레이션 →</button>`;
      const qBtn = document.getElementById('btn-sim-weather-quick');
      if (qBtn) qBtn.onclick = () => setScenario('weather');
    }

    renderPlanBTimerUI();
    renderIndoorAlternatives();
    renderVideoCatalog();
  }

  function renderPlanBTimerUI() {
    const steps = getPlanBSteps();
    const cur = steps[state.planB.currentStepIdx] || steps[0];

    const mm = String(Math.floor(state.planB.remainingSec / 60)).padStart(2, '0');
    const ss = String(state.planB.remainingSec % 60).padStart(2, '0');
    document.getElementById('timer-step-label').textContent = cur.label;
    document.getElementById('timer-display').textContent = `${mm}:${ss}`;
    document.getElementById('timer-status-text').textContent = state.planB.running ? '진행 중' : '대기 / 일시정지';
    document.getElementById('active-video-title').textContent = cur.title;
    document.getElementById('active-video-desc').textContent = cur.desc;
    document.getElementById('active-video-link').href = cur.video.url || 'https://www.data.go.kr/data/15119388/fileData.do';

    const circumference = 2 * Math.PI * 60;
    const progress = 1 - state.planB.remainingSec / cur.durationSec;
    const offset = circumference * (1 - Math.min(1, Math.max(0, progress)));
    const circle = document.getElementById('timer-progress-circle');
    circle.style.strokeDasharray = `${circumference.toFixed(1)}`;
    circle.style.strokeDashoffset = `${offset.toFixed(1)}`;

    document.getElementById('btn-timer-start').textContent = state.planB.running ? '⏸ 일시정지' : '▶ 타이머 시작';

    const doneCount = state.planB.completedSteps.filter(Boolean).length;
    const pct = Math.round((doneCount / 3) * 100);
    document.getElementById('planb-completion-badge').textContent = `오늘 완료율 ${pct}% (${doneCount}/3 단계)`;

    const stepsList = document.getElementById('planb-steps-list');
    stepsList.innerHTML = steps
      .map((s, idx) => {
        const isActive = idx === state.planB.currentStepIdx;
        const isDone = state.planB.completedSteps[idx];
        return `
          <div class="planb-step-card ${isActive ? 'active-step' : ''} ${isDone ? 'done-step' : ''}" data-step-idx="${idx}">
            <button type="button" class="step-check-btn" data-toggle-done="${idx}" aria-label="${escHtml(s.label)} 완료 체크">${isDone ? '✓' : ''}</button>
            <div class="step-body">
              <strong>${escHtml(s.label)} — ${escHtml(s.title)}</strong>
              <span>${escHtml(s.desc)}</span>
            </div>
            <span class="${isDone ? 'pill-green' : isActive ? 'pill-cyan' : 'pill-navy'}">${isDone ? '완료' : isActive ? '현재 단계' : '선택'}</span>
          </div>`;
      })
      .join('');

    stepsList.querySelectorAll('.planb-step-card').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-toggle-done]')) return;
        selectPlanBStep(Number(card.getAttribute('data-step-idx')));
      });
    });

    stepsList.querySelectorAll('[data-toggle-done]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = Number(btn.getAttribute('data-toggle-done'));
        state.planB.completedSteps[idx] = !state.planB.completedSteps[idx];
        renderPlanBTimerUI();
      });
    });
  }

  function selectPlanBStep(idx) {
    stopTimer();
    const steps = getPlanBSteps();
    state.planB.currentStepIdx = idx;
    state.planB.remainingSec = steps[idx].durationSec;
    renderPlanBTimerUI();
  }

  function stopTimer() {
    if (state.planB.timerHandle) {
      clearInterval(state.planB.timerHandle);
      state.planB.timerHandle = null;
    }
    state.planB.running = false;
  }

  function toggleTimer() {
    if (state.planB.running) {
      stopTimer();
      renderPlanBTimerUI();
      return;
    }
    state.planB.running = true;
    state.planB.timerHandle = setInterval(() => {
      if (state.planB.remainingSec > 0) {
        state.planB.remainingSec -= 1;
      } else {
        state.planB.completedSteps[state.planB.currentStepIdx] = true;
        if (state.planB.currentStepIdx < 2) {
          selectPlanBStep(state.planB.currentStepIdx + 1);
          return;
        }
        stopTimer();
      }
      renderPlanBTimerUI();
    }, 1000);
    renderPlanBTimerUI();
  }

  function renderIndoorAlternatives() {
    const listEl = document.getElementById('indoor-alt-list');
    if (!listEl) return;

    const openIndoor = state.data.centers.filter((c) => {
      if (c.isOutdoor) return false;
      if (state.scenario === 'closure' && c._key === 'olympic_pool') return false;
      return true;
    });

    listEl.innerHTML = openIndoor
      .slice(0, 4)
      .map((c) => {
        const st = getFacilityLiveStatus(c);
        return `
          <div class="indoor-alt-item">
            <strong>${escHtml(c.name)}</strong>
            <span>${escHtml(c.region)} · 추천: ${escHtml(c.sports.slice(0, 3).join(', '))}</span>
            <span style="color:#059669;font-weight:700;margin-top:4px;">정상 운영 · 예상혼잡 ${st.score}점 (${st.label})</span>
          </div>`;
      })
      .join('');
  }

  function renderVideoCatalog() {
    const listEl = document.getElementById('video-catalog-list');
    if (!listEl) return;

    let videos = state.data.videos;
    if (state.videoCategory !== 'all') {
      videos = videos.filter(
        (v) =>
          v.conditions.some((c) => c.includes(state.videoCategory)) ||
          v.category.includes(state.videoCategory) ||
          v.title.includes(state.videoCategory)
      );
    }

    const activeVidId = state.planB.selectedVideoId || (getPlanBSteps()[1]?.video?.id);

    listEl.innerHTML = videos
      .slice(0, 12)
      .map(
        (v) => `
        <div class="video-row-card ${v.id === activeVidId ? 'selected' : ''}" data-video-id="${escHtml(v.id)}">
          <div class="video-row-info">
            <strong>${escHtml(v.title)}</strong>
            <span>${escHtml(v.category)} · ${v.durationMin}분 · 조회 ${v.views.toLocaleString('ko-KR')}회 · ${escHtml(v.conditions.join(' / '))}</span>
          </div>
          <span class="${v.id === activeVidId ? 'pill-cyan' : 'pill-navy'}">${v.id === activeVidId ? '적용중' : '메인 적용'}</span>
        </div>`
      )
      .join('');

    listEl.querySelectorAll('.video-row-card').forEach((row) => {
      row.addEventListener('click', () => {
        state.planB.selectedVideoId = row.getAttribute('data-video-id');
        selectPlanBStep(1);
        renderVideoCatalog();
      });
    });
  }

  /* =========================================================================
     VIEW 5 Renderer: Data Pipeline, Schema Diff & 2028 Operations Monitor
     ========================================================================= */
  function getUnifiedDatasetRows() {
    const audit = state.data.schemaAudit || {};
    const ksponcoRows = (audit.datasets || []).map((d) => ({
      pk: String(d.pk),
      name: d.short_name || d.title,
      cycle: `${d.data_type === '오픈API' ? '오픈API' : '파일'}·${d.update_cycle}`,
      last: d.last_modified || '2026-11-29',
      next: d.next_scheduled_update || '실시간',
      status: String(d.validation_status || 'PASS').toUpperCase(),
      module: d.schema_adapter_rule || d.logical_group_name || '핵심 연계',
      rows: d.row_count_verified,
      isExternal: false,
    }));

    const extRows = (audit.external_apis || []).map((e) => ({
      pk: e.id || 'EXT-API',
      name: `${e.provider} · ${e.name}`,
      cycle: `외부·${e.cycle || '실시간'}`,
      last: '2026-11-29',
      next: e.cycle || '실시간',
      status: String(e.status || 'PASS').toUpperCase(),
      module: `조인키: ${e.join_key || '센터·일자'}`,
      rows: null,
      isExternal: true,
    }));

    return [...ksponcoRows, ...extRows];
  }

  function renderOpsMonitor() {
    const audit = state.data.schemaAudit || {};
    const ops = audit.ops_telemetry_2028 || {};
    const totalRows = Number(audit.total_csv_rows_harvested || 42823).toLocaleString('ko-KR');
    const llmUsd = Number(ops.llm_cost_monthly_usd ?? 0.78).toFixed(2);
    const llmKrw = Number(ops.llm_cost_monthly_krw ?? 1050).toLocaleString('ko-KR');
    const slaPct = ops.sla_target_pct ?? 99.7;

    document.getElementById('ops-kpi-grid').innerHTML = `
      <div class="ops-kpi-card">
        <div class="ops-kpi-label">실측 연계 데이터 (포털 58종 중)</div>
        <div class="ops-kpi-value tabular">${audit.total_logical_groups || 12}개군 (${audit.total_portal_pks || 15} PK)</div>
        <div class="ops-kpi-sub">공식 CSV 실측 ${totalRows}행 + 외부 3 API 검증</div>
      </div>
      <div class="ops-kpi-card accent-cyan">
        <div class="ops-kpi-label">일일 배치 캐싱 LLM 비용</div>
        <div class="ops-kpi-value tabular">$${llmUsd} / 월</div>
        <div class="ops-kpi-sub">06:00 KST 1회 배치 캐싱 (약 ${llmKrw}원/월)</div>
      </div>
      <div class="ops-kpi-card accent-green">
        <div class="ops-kpi-label">서버리스 호스팅 &amp; 목표 SLA</div>
        <div class="ops-kpi-value tabular">$0 / 월 · SLA ${slaPct}%</div>
        <div class="ops-kpi-sub">Vercel/Cloudflare 정적 캐시 폴백 무중단</div>
      </div>
      <div class="ops-kpi-card accent-orange">
        <div class="ops-kpi-label">서약서 제6조 소스 이관</div>
        <div class="ops-kpi-value">MIT · Docker 완료</div>
        <div class="ops-kpi-sub">PASS ${audit.pass_count ?? 14} · WARN ${audit.warn_count ?? 1} · FAIL ${audit.fail_count ?? 0}</div>
      </div>`;

    let rows = getUnifiedDatasetRows();
    if (state.opsFilter !== 'all') {
      if (state.opsFilter === '외부') rows = rows.filter((r) => r.isExternal);
      else rows = rows.filter((r) => !r.isExternal && r.cycle.includes(state.opsFilter));
    }

    document.getElementById('ops-dataset-tbody').innerHTML = rows
      .map((r) => {
        const stCls = r.status.includes('WARN') ? 'pill-orange' : r.status.includes('ADAPT') ? 'pill-cyan' : 'pill-green';
        const rowBadge = r.rows ? `<span style="color:#64748B;font-size:0.7rem;margin-left:4px;">(${Number(r.rows).toLocaleString('ko-KR')}행)</span>` : '';
        return `
          <tr>
            <td><span class="pk-code">${escHtml(r.pk)}</span></td>
            <td><strong>${escHtml(r.name)}</strong>${rowBadge}</td>
            <td style="white-space:nowrap;">${escHtml(r.cycle)}</td>
            <td class="tabular" style="font-size:0.73rem;color:#475569;white-space:nowrap;">${escHtml(r.last)} → ${escHtml(r.next)}</td>
            <td><span class="${stCls}">${escHtml(r.status)}</span></td>
            <td style="font-size:0.74rem;color:#334155;">${escHtml(r.module)}</td>
          </tr>`;
      })
      .join('');

    // Real Detected Diffs (1 representative per change_type for full visibility) + Heterogeneity Adapter Summary
    const diffs = audit.detected_diffs || [];
    const heteroNote = {
      title: '이기종 4대 센터 CSV 컬럼 자동 어댑터 (수강금액/강좌금액/금액 3종 통일)',
      tag: '스키마보정',
      detail: '시간구분자(-/~)·★특수문자·폐강 더미행 자동 정제 → 장애 0건 (PASS 14 / WARN 1)',
      pk: '4-Center',
    };

    const pickedDiffs = [];
    const seenTypes = new Set();
    for (const d of diffs) {
      if (pickedDiffs.length >= 3) break;
      if (!seenTypes.has(d.change_type)) {
        seenTypes.add(d.change_type);
        pickedDiffs.push(d);
      }
    }

    const displayDiffs = [
      heteroNote,
      ...pickedDiffs.map((d) => ({
        title: `${d.center_name} · ${d.title}`,
        tag: d.change_type,
        detail: `${d.sport} | ${d.before} → ${d.after} (${d.delta}) · 적용일 ${d.effective_date}`,
        pk: d.pk,
      })),
    ];

    document.getElementById('schema-diff-list').innerHTML = displayDiffs
      .map((d) => {
        const pillCls = d.tag.includes('신규') ? 'pill-cyan' : d.tag.includes('확대') || d.tag.includes('인하') ? 'pill-green' : 'pill-orange';
        return `
          <div class="diff-item">
            <div class="diff-item-top">
              <strong>${escHtml(d.title)}</strong>
              <span class="${pillCls}">${escHtml(d.tag)}</span>
            </div>
            <p>${escHtml(d.detail)} <span class="pk-code" style="margin-left:4px;">PK ${escHtml(d.pk)}</span></p>
          </div>`;
      })
      .join('');

    const totalMonthlyKrw = Number(ops.total_monthly_cost_krw ?? 2900).toLocaleString('ko-KR');
    document.getElementById('cost-breakdown-box').innerHTML = `
      <div class="cost-row">
        <div class="cost-row-head"><span>1. 정적 웹·CDN 호스팅 (Vercel / Cloudflare 무료 티어)</span><strong class="tabular">0원 / 월 ($0)</strong></div>
        <div class="cost-bar-bg"><div class="cost-bar-fill" style="width:4%;background:#10B981;"></div></div>
      </div>
      <div class="cost-row">
        <div class="cost-row-head"><span>2. 1일 1회(06:00) 배치 캐싱 LLM 공지 요약 API</span><strong class="tabular">약 ${llmKrw}원 / 월 ($${llmUsd})</strong></div>
        <div class="cost-bar-bg"><div class="cost-bar-fill" style="width:16%;background:#0095D9;"></div></div>
      </div>
      <div class="cost-row">
        <div class="cost-row-head"><span>3. 도메인·GitHub Actions 수집·헬스체크 (연 22,000원)</span><strong class="tabular">약 1,850원 / 월</strong></div>
        <div class="cost-bar-bg"><div class="cost-bar-fill" style="width:24%;background:#003366;"></div></div>
      </div>
      <div class="cost-total-banner">
        ✅ 실측 월 운영비 약 ${totalMonthlyKrw}원 (보수적 상한 월 1.2만원 / 연 15만원 이내) · 2028년 무중단 &amp; MIT/Docker 소스 이관 보증
      </div>`;
  }

  /* =========================================================================
     Global Controls & Event Wiring
     ========================================================================= */
  function switchTab(tabId) {
    state.activeTab = tabId;
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      const active = btn.getAttribute('data-tab') === tabId;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.view-panel').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `view-${tabId}`);
    });

    if (tabId === 'dashboard') renderDashboard();
    else if (tabId === 'heatmap') renderHeatmapView();
    else if (tabId === 'ai-coach') renderAiCoach();
    else if (tabId === 'plan-b') renderPlanBView();
    else if (tabId === 'ops-monitor') renderOpsMonitor();
  }

  function setScenario(scenario) {
    state.scenario = scenario;
    document.querySelectorAll('.sim-btn').forEach((btn) => {
      const active = btn.getAttribute('data-scenario') === scenario;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    // Reset Plan B main video override to the scenario-specific routine template
    state.planB.selectedVideoId = null;

    if (scenario === 'closure') {
      const pool = state.data.centers.find((c) => c._key === 'olympic_pool');
      if (pool) state.mapSelectedCenterId = pool.id;
    }

    renderDashboard();
    if (state.activeTab === 'heatmap') renderHeatmapView();
    if (state.activeTab === 'ai-coach') renderAiCoach();
    if (state.activeTab === 'plan-b') renderPlanBView();

    if (state.seniorMode) {
      document.getElementById('senior-voice-caption').textContent = SCENARIO_PROFILES[scenario].voiceText;
    }
  }

  function toggleSeniorMode(forceState) {
    state.seniorMode = typeof forceState === 'boolean' ? forceState : !state.seniorMode;
    document.documentElement.classList.toggle('senior-mode', state.seniorMode);
    document.body.classList.toggle('senior-mode', state.seniorMode);
    document.getElementById('btn-senior-mode').setAttribute('aria-pressed', String(state.seniorMode));
    document.getElementById('senior-assist-bar').classList.toggle('hidden', !state.seniorMode);
    if (state.seniorMode) {
      document.getElementById('senior-voice-caption').textContent = SCENARIO_PROFILES[state.scenario].voiceText;
    }
  }

  function triggerVoiceReadout() {
    const text = SCENARIO_PROFILES[state.scenario].voiceText;
    document.getElementById('senior-voice-caption').textContent = `🔊 [음성 안내 재생 중] ${text}`;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = 'ko-KR';
        utter.rate = 0.92;
        window.speechSynthesis.speak(utter);
      } catch {
        // Fallback caption already displayed
      }
    }
  }

  function populateCenterSelectors() {
    const globalSel = document.getElementById('global-center-select');
    const coachSel = document.getElementById('coach-center');
    const opts = state.data.centers
      .map((c) => `<option value="${escHtml(c.id)}">${escHtml(c.name)} (${escHtml(c.region)})</option>`)
      .join('');
    globalSel.innerHTML = `<option value="all">전체 ${state.data.centers.length}개 공공 스포츠시설 (3대 권역)</option>${opts}`;
    coachSel.innerHTML = `<option value="all">수도권 5대 거점 전체</option>${opts}`;
  }

  function bindEvents() {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
    });

    document.querySelectorAll('.sim-btn').forEach((btn) => {
      btn.addEventListener('click', () => setScenario(btn.getAttribute('data-scenario')));
    });

    document.getElementById('btn-senior-mode').addEventListener('click', () => toggleSeniorMode());
    document.getElementById('btn-senior-exit').addEventListener('click', () => toggleSeniorMode(false));
    document.getElementById('btn-voice-readout').addEventListener('click', triggerVoiceReadout);

    document.getElementById('global-center-select').addEventListener('change', (e) => {
      state.selectedCenterId = e.target.value;
      if (state.selectedCenterId !== 'all') state.mapSelectedCenterId = state.selectedCenterId;
      renderDashboard();
      if (state.activeTab === 'heatmap') renderHeatmapView();
    });

    document.querySelectorAll('[data-notice-cat]').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.noticeCategory = chip.getAttribute('data-notice-cat');
        document.querySelectorAll('[data-notice-cat]').forEach((c) => c.classList.toggle('active', c === chip));
        renderNotices();
      });
    });

    const rerunCoach = () => {
      state.coach.age = document.getElementById('coach-age').value;
      state.coach.grade = document.getElementById('coach-grade').value;
      state.coach.goal = document.getElementById('coach-goal').value;
      state.coach.time = document.getElementById('coach-time').value;
      state.coach.center = document.getElementById('coach-center').value;
      state.coach.budget = Number(document.getElementById('coach-budget').value);
      document.getElementById('coach-budget-val').textContent = `${state.coach.budget.toLocaleString('ko-KR')}원 이하`;
      renderAiCoach();
    };

    ['coach-age', 'coach-grade', 'coach-goal', 'coach-time', 'coach-center'].forEach((id) => {
      document.getElementById(id).addEventListener('change', rerunCoach);
    });
    document.getElementById('coach-budget').addEventListener('input', rerunCoach);

    document.getElementById('btn-run-ai-match').addEventListener('click', () => {
      state.coach.query = document.getElementById('ai-nl-query').value;
      applyNaturalLanguageQuery(state.coach.query);
      renderAiCoach();
    });

    document.getElementById('ai-nl-query').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        state.coach.query = e.target.value;
        applyNaturalLanguageQuery(state.coach.query);
        renderAiCoach();
      }
    });

    const PRESET_MAP = {
      worker: '3등급 직장인, 퇴근 후 9만원 이하 송파 수영·헬스',
      senior: '시니어 무릎 부담 없는 오전 아쿠아로빅·요가',
      kids: '어린이 방과후 체능·수영 입문 강좌 추천',
    };
    document.querySelectorAll('.preset-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const text = PRESET_MAP[chip.getAttribute('data-preset')] || chip.textContent;
        document.getElementById('ai-nl-query').value = text;
        state.coach.query = text;
        applyNaturalLanguageQuery(text);
        renderAiCoach();
      });
    });

    document.getElementById('btn-reset-coach').addEventListener('click', () => {
      state.coach = { query: '', age: '2030', grade: '3등급', goal: '체중감량', time: 'all', center: 'all', budget: 120000 };
      document.getElementById('ai-nl-query').value = '';
      syncCoachFormInputs();
      renderAiCoach();
    });

    document.getElementById('btn-timer-start').addEventListener('click', toggleTimer);
    document.getElementById('btn-timer-next').addEventListener('click', () => selectPlanBStep((state.planB.currentStepIdx + 1) % 3));
    document.getElementById('btn-timer-reset').addEventListener('click', () => {
      state.planB.completedSteps = [false, false, false];
      selectPlanBStep(0);
    });

    document.querySelectorAll('[data-video-cat]').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.videoCategory = chip.getAttribute('data-video-cat');
        document.querySelectorAll('[data-video-cat]').forEach((c) => c.classList.toggle('active', c === chip));
        renderVideoCatalog();
      });
    });

    document.querySelectorAll('[data-ops-type]').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.opsFilter = chip.getAttribute('data-ops-type');
        document.querySelectorAll('[data-ops-type]').forEach((c) => c.classList.toggle('active', c === chip));
        renderOpsMonitor();
      });
    });

    document.getElementById('btn-test-proxy').addEventListener('click', async () => {
      const out = document.getElementById('proxy-test-result');
      out.classList.remove('hidden');
      out.textContent = 'GET /api/live-proxy?pk=15056513 호출 중...';
      try {
        const res = await fetch('/api/live-proxy?pk=15056513');
        const json = await res.json();
        out.textContent = `[HTTP ${res.status}] mode=${json.mode} | pk=${json.pk} (${json.dataset_name}) | cache_hit=${json.cache_hit} | items=${json.count ?? 'ok'} | fetched_at=${json.fetched_at}`;
      } catch (err) {
        out.textContent = `[Static Mode] 정적 CDN 배포 환경에서는 검증 배치 캐시(data/notices.json)가 자동 서빙됩니다. (${err.message})`;
      }
    });
  }

  /* =========================================================================
     Bootstrap
     ========================================================================= */
  async function init() {
    bindEvents();
    const loadingBanner = document.getElementById('loading-banner');

    try {
      const [centersRaw, coursesRaw, videosRaw, noticesRaw, utilizationRaw, auditRaw] = await Promise.all([
        fetchJson('/data/centers.json'),
        fetchJson('/data/courses.json'),
        fetchJson('/data/videos.json'),
        fetchJson('/data/notices.json'),
        fetchJson('/data/utilization.json'),
        fetchJson('/data/schema_audit.json'),
      ]);

      state.data.centers = normalizeCenters(centersRaw);
      state.data.courses = normalizeCourses(coursesRaw);
      state.data.coursesMeta = coursesRaw || {};
      state.data.videos = normalizeVideos(videosRaw);
      state.data.videosMeta = videosRaw || {};
      state.data.routines30 = (videosRaw && videosRaw.routines_30min) || [];
      state.data.notices = normalizeNotices(noticesRaw);
      state.data.utilization = utilizationRaw;
      state.data.schemaAudit = auditRaw;

      if (state.data.centers.length > 0) {
        state.mapSelectedCenterId = state.data.centers[0].id;
      }

      populateCenterSelectors();
      syncCoachFormInputs();
      loadingBanner.classList.add('hidden');

      renderDashboard();
      renderHeatmapView();
      renderAiCoach();
      renderPlanBView();
      renderOpsMonitor();
    } catch (err) {
      loadingBanner.textContent = `데이터 로드 오류: ${err.message}`;
      console.error('[오늘의 올팍핏] Data bootstrap error:', err);
    }
  }

  window.addEventListener('DOMContentLoaded', init);
})();
