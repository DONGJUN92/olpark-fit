/**
 * 오늘의 올팍핏 (Today's Olpark Fit) — Stage 2 Upgraded Frontend Application
 * 한국체육산업개발(주) 공공데이터 12기능군(15PK · 실측 42,823행 · 현행 강좌 2,275건) + 외부 연계 설계 3종
 *
 * Stage 2 Upgrades:
 *  - Unified DCI thresholds directly from utilization.json (48 / 68 / 82, 0/306 color-grade mismatches)
 *  - Full 2,275-course search over courses_index.json with Korean NL parser, negation, zero state bleed, honest 0-match handling
 *  - End-to-end links (register_url, source_url, raw_body expansion) + localStorage persistence (olpark_fit_state_v2)
 *  - Real KST date + regular holiday auto-detection + single-source weather/PM2.5 from centers.json
 *  - Global center selector synchronized across all 5 tabs + reverse-synced from map pins
 *  - Plan B dynamic video metadata (duration, coach_tip, equipment_label, is_promo_clip) + instant senior routine switch + voice stop
 *  - Tab 5 6-PK interactive KCISA proxy tester + honest external API readiness badges
 */

'use strict';

(() => {
  const STORAGE_KEY = 'olpark_fit_state_v2';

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
    showAllNotices: false,
    videoCategory: 'all',
    opsFilter: 'all',
    selectedHeatmapCell: null, // { centerId, hour }
    showMoreCourses: false,
    bookmarks: [], // persisted course IDs
    streakCount: 0,
    lastCompletedDate: null,
    data: {
      centers: [],
      coursesCurated: [],
      coursesIndex: [],
      coursesById: new Map(),
      coursesMeta: {},
      videos: [],
      videosMeta: {},
      routines30: [],
      notices: [],
      utilization: null,
      schemaAudit: null,
      dciThresholds: { free_max: 47.9, normal_max: 67.9, busy_max: 81.9, very_busy_min: 82.0 },
    },
    coach: {
      query: '',
      age: '2030',
      grade: '3등급',
      goal: 'all',
      time: 'all',
      center: 'all',
      regionFilter: null,
      budget: 120000,
      budgetExplicit: false,
      excludedSports: [],
      requiredSports: [],
      wantWeekend: false,
      wantWomenOnly: false,
      wantBeginner: false,
      wantFreeSwim: false,
      queryMode: 'filter', // 'filter' | 'nl'
      outOfDomain: false,
      feedbackMsg: '',
      feedbackWarn: false,
    },
    planB: {
      selectedVideoId: null,
      currentStepIdx: 0,
      remainingSec: 300,
      running: false,
      timerHandle: null,
      completedSteps: [false, false, false],
    },
  };

  const SCENARIO_TO_DATA_KEY = {
    normal: 'normal',
    weather: 'rain_dust',
    closure: 'pool_maintenance',
  };

  const MAP_LAYOUT_COORDS = {
    ilsan: { x: 130, y: 112, regionLabel: '고양 일산' },
    olympic_sports: { x: 368, y: 158, regionLabel: '서울 송파' },
    olympic_pool: { x: 560, y: 158, regionLabel: '서울 송파' },
    olympic_tennis: { x: 368, y: 214, regionLabel: '서울 송파' },
    olpark_soccer: { x: 560, y: 214, regionLabel: '서울 송파' },
    bundang: { x: 560, y: 326, regionLabel: '성남 분당' },
  };

  const HOURS = Array.from({ length: 17 }, (_, i) => i + 6); // 06:00 ~ 22:00

  /* =========================================================================
     KST Date & KSPO&CO Regular Holiday Auto-Detector
     ========================================================================= */
  function getKstTodayInfo() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
    }).formatToParts(now);

    const getP = (t) => (parts.find((p) => p.type === t) || {}).value || '';
    const year = Number(getP('year'));
    const month = Number(getP('month'));
    const day = Number(getP('day'));
    const wdMap = { Sun: '일', Mon: '월', Tue: '화', Wed: '수', Thu: '목', Fri: '금', Sat: '토' };
    const wdShort = getP('weekday');
    const wdKo = wdMap[wdShort] || '';
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const display = `${year}.${String(month).padStart(2, '0')}.${String(day).padStart(2, '0')} (${wdKo})`;

    const nthWeek = Math.ceil(day / 7);
    const isSunday = wdShort === 'Sun';
    const isSongpaHoliday = isSunday && (nthWeek === 1 || nthWeek === 3);
    const isGyeonggiHoliday = isSunday && (nthWeek === 2 || nthWeek === 4);

    let holidayBadge = '전 거점 정상 개관일 (정기휴관 아님)';
    let isHolidayToday = false;
    if (isSongpaHoliday) {
      holidayBadge = `⚠️ ${nthWeek}째 일요일 · 송파(올림픽스포츠·수영장) 정기휴관`;
      isHolidayToday = true;
    } else if (isGyeonggiHoliday) {
      holidayBadge = `⚠️ ${nthWeek}째 일요일 · 분당·일산센터 정기휴관`;
      isHolidayToday = true;
    }

    return { year, month, day, wdKo, iso, display, nthWeek, isSongpaHoliday, isGyeonggiHoliday, holidayBadge, isHolidayToday };
  }

  /* =========================================================================
     localStorage Persistence (olpark_fit_state_v2)
     ========================================================================= */
  function loadPersistedState() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (typeof saved.seniorMode === 'boolean') state.seniorMode = saved.seniorMode;
      if (typeof saved.selectedCenterId === 'string') state.selectedCenterId = saved.selectedCenterId;
      if (['normal', 'weather', 'closure'].includes(saved.scenario)) state.scenario = saved.scenario;
      if (Array.isArray(saved.bookmarks)) state.bookmarks = saved.bookmarks.filter((x) => typeof x === 'string');
      if (typeof saved.streakCount === 'number') state.streakCount = saved.streakCount;
      if (typeof saved.lastCompletedDate === 'string') state.lastCompletedDate = saved.lastCompletedDate;

      const todayIso = getKstTodayInfo().iso;
      if (saved.completedDate === todayIso && Array.isArray(saved.completedSteps) && saved.completedSteps.length === 3) {
        state.planB.completedSteps = saved.completedSteps.map(Boolean);
      }
    } catch {
      // Ignore storage restrictions
    }
  }

  function savePersistedState() {
    try {
      const todayIso = getKstTodayInfo().iso;
      const payload = {
        seniorMode: state.seniorMode,
        selectedCenterId: state.selectedCenterId,
        scenario: state.scenario,
        bookmarks: state.bookmarks,
        completedDate: todayIso,
        completedSteps: state.planB.completedSteps,
        streakCount: state.streakCount,
        lastCompletedDate: state.lastCompletedDate,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota / private mode
    }
  }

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

  function hourToTimeSlot(hour) {
    if (hour < 12) return 'morning';
    if (hour < 18) return 'afternoon';
    return 'evening';
  }

  async function fetchJson(url) {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res.json();
  }

  /* =========================================================================
     Unified DCI Classification (Single Source from utilization.json thresholds)
     ========================================================================= */
  function classifyDci(dciScore, closed, explicitLevel) {
    if (closed) {
      return { cls: 'hm-closed', level: '휴관', pill: 'pill-red', color: '#DC2626', code: 'closed' };
    }
    const th = state.data.dciThresholds;
    const score = Number(dciScore);
    if (score >= th.very_busy_min || explicitLevel === '매우혼잡') {
      return { cls: 'hm-peak', level: '매우혼잡', pill: 'pill-red', color: '#DC2626', code: 'peak' };
    }
    if (score > th.normal_max || explicitLevel === '혼잡') {
      return { cls: 'hm-high', level: '혼잡', pill: 'pill-orange', color: '#D97706', code: 'warn' };
    }
    if (score > th.free_max || explicitLevel === '보통') {
      return { cls: 'hm-mid', level: '보통', pill: 'pill-cyan', color: '#0095D9', code: 'mid' };
    }
    return { cls: 'hm-low', level: '여유', pill: 'pill-green', color: '#10B981', code: 'good' };
  }

  /* =========================================================================
     Data Normalizers (Stage 1 Verified Schemas)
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
        weatherScenarios: c.weather_air_scenarios || {},
        mapX: layout.x,
        mapY: layout.y,
      };
    });
  }

  function isKidsCourse(course) {
    const name = course.name || '';
    const target = course.target || '';
    // Explicit kid age/grade parentheses in course name (e.g. (5세), (7세), (2학년), (3학년)) or kid labels ALWAYS mean kids
    if (/\(\s*\d+\s*(세|학년)\s*\)|어린이|초등|유아|유소년|키즈|주니어|방학특강|방특/.test(name)) {
      return true;
    }
    if (typeof course.isKidsOnly === 'boolean') return course.isKidsOnly;
    if (/성인/.test(target)) return false;
    return /(어린이|초등|유아|유소년|키즈|주니어)/.test(target);
  }

  function inferCourseGoals(sport, name) {
    const s = `${sport} ${name}`.toLowerCase();
    const goals = [];
    if (/(수영|아쿠아|생존수영|아티스틱|수구)/.test(s)) goals.push('수영입문');
    if (/(다이어트|줌바|스피닝|에어로빅|댄스|hiit|바디슬림|점핑|트램폴린|서킷|러닝|워킹|헬스|수영)/.test(s)) goals.push('체중감량');
    if (/(필라테스|요가|snpe|s\.n\.p\.e|바른자세|헬스|trx|바디|아쿠아|재활|스트레칭|발레|실버)/.test(s)) goals.push('근력·재활');
    if (/(수영|테니스|축구|배드민턴|농구|탁구|스쿼시|스피닝|사이클|러닝|검도|노르딕)/.test(s)) goals.push('심폐지구력');
    if (/(어린이|초등|유아|성장|방학|방특|\(\s*\d+\s*(세|학년)\s*\))/.test(s)) goals.push('어린이체능');
    return goals.length > 0 ? goals : ['체중감량', '근력·재활'];
  }

  function inferFitnessTags(sport, name, kidsFlag) {
    if (kidsFlag) return ['어린이', '참가'];
    const s = `${sport} ${name}`.toLowerCase();
    if (/(실버|아쿠아|요가|노르딕|라인댄스|바른자세|snpe|s\.n\.p\.e|가요|웰빙)/.test(s)) {
      return ['2등급', '3등급', '참가', '시니어'];
    }
    if (/(고급|연수|마스터|hiit|스피닝|트램폴린|크로스|서킷|검도|스쿼시)/.test(s)) {
      return ['1등급', '2등급'];
    }
    return ['1등급', '2등급', '3등급', '참가'];
  }

  function inferLevel(name) {
    if (/(신기초|초보|입문|처음|기초)/.test(name)) return '입문·초급';
    if (/(초급|초\.중급)/.test(name)) return '초·중급';
    if (/(중급|교정)/.test(name)) return '중급';
    if (/(고급|상급|연수|마스터|심화)/.test(name)) return '상급';
    return '전수준';
  }

  function normalizeCoursesIndex(indexRaw, curatedRaw) {
    const curatedArr = Array.isArray(curatedRaw) ? curatedRaw : (curatedRaw && curatedRaw.courses) || [];
    const curatedMap = new Map(curatedArr.map((c) => [c.id, c]));
    const indexArr = Array.isArray(indexRaw) ? indexRaw : (indexRaw && indexRaw.courses) || [];

    const normalized = indexArr.map((item) => {
      const extra = curatedMap.get(item.id) || {};
      const timeStr = item.time || '09:00~09:50';
      const [startTime = '09:00', endTime = '09:50'] = timeStr.split(/[~-]/).map((s) => s.trim());
      const startHour = parseInt(startTime.split(':')[0], 10);
      const safeStartHour = Number.isFinite(startHour) ? startHour : 9;
      const centerKey = canonicalCenterKey({ id: item.center_id, name: item.center_name });
      const indoor = !(centerKey === 'olympic_tennis' || centerKey === 'olpark_soccer') || String(item.name || '').includes('실내');
      const isKids = isKidsCourse({ name: item.name, target: item.target_group, isKidsOnly: item.is_kids_only });

      return {
        id: item.id,
        centerId: item.center_id,
        centerKey,
        centerName: item.center_name,
        region: item.region || '',
        sourcePk: String(item.source_pk || '15110953'),
        updateCycle: extra.update_cycle || (String(item.source_pk) === '15110953' ? '반기' : '연간'),
        sport: item.sport || extra.category || '생활체육',
        category: item.sport || extra.category || '생활체육',
        name: item.name || extra.title || '공공 스포츠 강좌',
        target: item.target_group || '성인',
        level: extra.level || inferLevel(item.name || ''),
        days: item.days || '월·수·금',
        startTime,
        endTime,
        startHour: safeStartHour,
        timeRange: timeStr,
        timeSlot: item.time_slot || hourToTimeSlot(safeStartHour),
        fee: Number(item.fee ?? extra.fee_krw ?? 0),
        capacity: Number(item.capacity ?? extra.capacity ?? 20),
        period: item.period || '',
        registerUrl: item.register_url || extra.register_url || 'https://www.ksponco.or.kr/spm',
        isKidsOnly: isKids,
        isWomenOnly: Boolean(item.is_women_only) || /여성/.test(item.name || ''),
        isWeekend: Boolean(item.is_weekend) || /(토|일)/.test(item.days || ''),
        indoor,
        diffStatus: item.diff_badge || extra.diff_status || '정규운영',
        diffDetail: extra.diff_detail || '',
        closingRisk: item.closing_risk || extra.closing_risk || '보통',
        gradeTags: Array.isArray(extra.fitness100_tags) ? extra.fitness100_tags : inferFitnessTags(item.sport || '', item.name || '', isKids),
        goals: Array.isArray(extra.goals) ? extra.goals : inferCourseGoals(item.sport || '', item.name || ''),
        isCurated: curatedMap.has(item.id),
      };
    });

    const byId = new Map(normalized.map((c) => [c.id, c]));
    return { normalized, byId, curatedArr };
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
      equipmentNeeded: v.equipment_needed || 'mat',
      equipmentLabel: v.equipment_label || '매트 1장',
      isPromoClip: Boolean(v.is_promo_clip),
      coachTip: v.coach_tip || '호흡을 고르게 유지하며 관절에 무리가 가지 않는 범위에서 따라 하세요.',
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
      date: n.date || '',
      title: n.raw_title,
      body: n.raw_body || '',
      bodySource: n.body_source || 'official_board_summary',
      category: n.ai_category || '접수안내',
      severity: String(n.ai_severity || 'info').toLowerCase(),
      summary: n.ai_summary_1line || n.raw_title,
      action: n.recommended_action || '방문 전 공식 게시판을 확인해 주세요.',
      planBTrigger: Boolean(n.plan_b_trigger),
      scenarioMode: n.scenario_mode || 'always',
      sourceUrl: n.source_url || 'https://www.ksponco.or.kr',
      verifiedReal: Boolean(n.verified_real_notice),
      isSimulation: Boolean(n.is_simulation),
      badgeLabel: n.badge_label || (n.is_simulation ? '시뮬레이션' : '기관 실공지'),
    }));
  }

  /* =========================================================================
     Weather Single Source of Truth (directly from centers.json)
     ========================================================================= */
  function getActiveWeatherSnapshot() {
    const scKey = SCENARIO_TO_DATA_KEY[state.scenario] || 'normal';
    const refCenter =
      state.selectedCenterId !== 'all'
        ? getCenterById(state.selectedCenterId)
        : getCenterById('olympic_sports');
    const ws = (refCenter && refCenter.weatherScenarios && refCenter.weatherScenarios[scKey]) || {
      temp_c: 14.2,
      feels_like_c: 12.8,
      rain_prob: 10,
      pm25: 12,
      pm25_grade: '좋음',
      summary: '전 거점 정상 운영',
    };
    return { center: refCenter, ws, scKey };
  }

  function getScenarioNarrative() {
    const { center, ws } = getActiveWeatherSnapshot();
    const scopeLabel = state.selectedCenterId === 'all' ? '수도권 5대 거점 6개 시설' : center.name;

    if (state.scenario === 'weather') {
      return {
        chip: '🚨 데모 시뮬레이션 · 기상·초미세먼지 경보',
        headline: `[${scopeLabel}] 우천(${ws.rain_prob}%)·PM2.5 ${ws.pm25_grade}(${ws.pm25}㎍/㎥) — Plan B 30분 홈트 즉시 전환`,
        subtext: `기온 ${ws.temp_c}°C(체감 ${ws.feels_like_c}°C). 야외 테니스장·축구장 이용 자제를 권고하며(실측 15133891 일일입장 -67.6%), 실내 대체 또는 30분 홈트로 운동 루틴을 지켜드립니다.`,
        ctaText: '⚡ Plan B 30분 대체 홈트 시작 →',
        ctaTab: 'plan-b',
        pills: [
          { label: '기온', value: `${ws.temp_c}°C` },
          { label: '체감온도', value: `${ws.feels_like_c}°C` },
          { label: '강수확률', value: `${ws.rain_prob}% 비` },
          { label: `PM2.5 (${center.region})`, value: `${ws.pm25}㎍/㎥ ${ws.pm25_grade}` },
        ],
        voiceText: `기상 및 초미세먼지 주의 안내입니다. 현재 ${scopeLabel} 기준 기온 ${ws.temp_c}도, 강수확률 ${ws.rain_prob}퍼센트, 초미세먼지 ${ws.pm25}마이크로그램 ${ws.pm25_grade} 단계입니다. 야외 운동을 자제하시고 실내 대체 종목이나 30분 홈트레이닝으로 전환해 주세요.`,
      };
    }

    if (state.scenario === 'closure') {
      return {
        chip: '🚫 데모 시뮬레이션 · 올림픽수영장 수질점검 휴관',
        headline: `[${scopeLabel}] 올림픽수영장 수질점검 임시휴관 감지 — 대체 거점·30분 홈트 자동 매칭`,
        subtext: `PK 15059528(KSCswno) 시뮬레이션 휴관 경보가 활성화되었습니다. 헛걸음 방지를 위해 인근 올림픽스포츠센터 정상 운영 종목 또는 Plan B 30분 홈트로 안내합니다.`,
        ctaText: '⚡ 수영장 휴관 Plan B 대체 플랜 보기 →',
        ctaTab: 'plan-b',
        pills: [
          { label: '기온', value: `${ws.temp_c}°C` },
          { label: '수영장 상태', value: '임시 휴관' },
          { label: '인근 대체', value: '올림픽센터 정상' },
          { label: `PM2.5 (${center.region})`, value: `${ws.pm25}㎍/㎥ ${ws.pm25_grade}` },
        ],
        voiceText: `긴급 시설 휴관 시뮬레이션 안내입니다. 올림픽수영장이 오늘 수질 점검으로 임시 휴관합니다. 헛걸음하지 마시고 인근 올림픽스포츠센터 실내 종목이나 30분 대체 홈트레이닝을 이용해 주세요.`,
      };
    }

    return {
      chip: '일일 브리핑 · 정상 쾌적 (스냅샷 기준)',
      headline: state.selectedCenterId === 'all'
        ? '오늘 5대 거점 야외·실내 운동 모두 쾌적! 송파·분당·일산 6개 시설 정상 운영'
        : `${center.name} 오늘 쾌적 정상 운영 · ${ws.summary || '여유 시간대 방문 추천'}`,
      subtext: `기온 ${ws.temp_c}°C(체감 ${ws.feels_like_c}°C) · 강수확률 ${ws.rain_prob}% · 에어코리아 기준 PM2.5 ${ws.pm25}㎍/㎥(${ws.pm25_grade}). 현행 강좌 2,275건과 시간대별 예상혼잡 지수를 확인해 보세요.`,
      ctaText: '시간대별 예상혼잡 히트맵 보기 →',
      ctaTab: 'heatmap',
      pills: [
        { label: '기온', value: `${ws.temp_c}°C` },
        { label: '체감온도', value: `${ws.feels_like_c}°C` },
        { label: '강수확률', value: `${ws.rain_prob}%` },
        { label: `PM2.5 (${center.region})`, value: `${ws.pm25}㎍/㎥ ${ws.pm25_grade}` },
      ],
      voiceText: `오늘의 올팍핏 음성 안내입니다. 현재 ${scopeLabel} 정상 운영 중입니다. 기온 ${ws.temp_c}도, 강수확률 ${ws.rain_prob}퍼센트, 초미세먼지 ${ws.pm25}마이크로그램 ${ws.pm25_grade} 단계로 운동하기 쾌적합니다.`,
    };
  }

  /* =========================================================================
     Demand Congestion Index Accessor (100% Unified with utilization.json)
     ========================================================================= */
  function getHourCongestion(center, hour) {
    const util = state.data.utilization;
    const scKey = SCENARIO_TO_DATA_KEY[state.scenario] || 'normal';
    const slots = util && util.hourly_congestion && util.hourly_congestion[scKey] && util.hourly_congestion[scKey][center._key];

    if (Array.isArray(slots)) {
      const found = slots.find((s) => Number(s.hour) === Number(hour));
      if (found) {
        const rawScore = Number(found.dci_score || 0);
        const closed = Boolean(found.closed);
        const gradeInfo = classifyDci(rawScore, closed, found.level);
        return {
          scoreRaw: rawScore,
          scoreDisplay: rawScore.toFixed(1),
          scoreInt: Math.round(rawScore),
          level: gradeInfo.level,
          cls: gradeInfo.cls,
          pill: gradeInfo.pill,
          color: gradeInfo.color,
          code: gradeInfo.code,
          closed,
          trendScore: Math.round(Number(found.components?.trend_score ?? 50)),
          courseDensity: Math.round(Number(found.components?.course_density_score ?? 45)),
          weatherWeight: Math.round(Number(found.components?.weather_inflow_weight ?? 40)),
          coursesCount: Number(found.active_courses_count ?? 0),
          slotCapacity: Number(found.active_capacity_sum ?? 0),
        };
      }
    }

    const fallbackGrade = classifyDci(48.0, false, '보통');
    return {
      scoreRaw: 48.0,
      scoreDisplay: '48.0',
      scoreInt: 48,
      level: fallbackGrade.level,
      cls: fallbackGrade.cls,
      pill: fallbackGrade.pill,
      color: fallbackGrade.color,
      code: fallbackGrade.code,
      closed: false,
      trendScore: 50,
      courseDensity: 45,
      weatherWeight: 45,
      coursesCount: 0,
      slotCapacity: 0,
    };
  }

  function getFacilityLiveStatus(center) {
    const dci = getHourCongestion(center, 12); // Representative midday 12:00 snapshot
    if (dci.closed) {
      return { code: 'closed', label: '임시휴관', color: '#DC2626', pill: 'pill-red', scoreDisplay: '0.0', note: '수질점검 임시휴관 (PK 15059528 시뮬레이션)' };
    }
    if (state.scenario === 'weather' && center.isOutdoor) {
      return { code: 'warn', label: '우천주의', color: '#D97706', pill: 'pill-orange', scoreDisplay: dci.scoreDisplay, note: '강수·PM2.5 매우나쁨 · Plan B 실내전환 권장' };
    }
    const noteMap = {
      good: '12:00 기준 여유 · 지금 방문 최적',
      mid: '12:00 기준 보통 · 쾌적 이용 가능',
      warn: '12:00 기준 혼잡 · 비피크 시간대 권장',
      peak: '12:00 기준 매우혼잡 · 대체 시간 권장',
    };
    return {
      code: dci.code,
      label: dci.level,
      color: dci.color,
      pill: dci.pill,
      scoreDisplay: dci.scoreDisplay,
      note: noteMap[dci.code] || '정상 운영',
    };
  }

  /* =========================================================================
     VIEW 1 Renderer: Dashboard, Map, Facility Drawer, Notices
     ========================================================================= */
  function renderDashboard() {
    const today = getKstTodayInfo();
    const narrative = getScenarioNarrative();

    // 1. Hero Verdict Banner
    const hero = document.getElementById('hero-verdict');
    hero.className = `hero-verdict status-${state.scenario}`;
    document.getElementById('hero-chip').textContent = narrative.chip;
    document.getElementById('hero-date').textContent = `${today.display} KST 기준 · 12:00 DCI 스냅샷`;

    const holidayPill = document.getElementById('regular-holiday-pill');
    holidayPill.textContent = today.holidayBadge;
    holidayPill.classList.toggle('is-holiday', today.isHolidayToday);

    document.getElementById('hero-headline').textContent = narrative.headline;
    document.getElementById('hero-subtext').textContent = narrative.subtext;

    const ctaBtn = document.getElementById('hero-cta-btn');
    ctaBtn.textContent = narrative.ctaText;
    ctaBtn.onclick = () => switchTab(narrative.ctaTab);

    document.getElementById('hero-weather-pills').innerHTML = narrative.pills
      .map(
        (w) => `
        <div class="weather-pill">
          <span class="weather-pill-label">${escHtml(w.label)}</span>
          <strong class="weather-pill-val tabular">${escHtml(w.value)}</strong>
        </div>`
      )
      .join('');

    document.getElementById('planb-alert-dot').classList.toggle('hidden', state.scenario === 'normal');

    renderMapPins();
    renderFacilityDrawer();

    // 4. KPI Mini-Strip (reacts to global center selector!)
    const selCenter = state.selectedCenterId !== 'all' ? getCenterById(state.selectedCenterId) : null;
    const activeNotices = getEffectiveNotices();
    const filteredNotices = selCenter
      ? activeNotices.filter((n) => n.centerKey === selCenter._key || n.isSimulation)
      : activeNotices;
    const alertCount = filteredNotices.filter((n) => n.severity === 'critical' || n.severity === 'warning').length;
    const totalActiveCourses = selCenter
      ? Number(selCenter.summaryStats.active_courses || state.data.coursesIndex.filter((c) => c.centerKey === selCenter._key).length)
      : state.data.coursesIndex.length;
    const totalVideos = state.data.videosMeta.total_harvested_videos || 56;

    document.getElementById('dashboard-kpi-strip').innerHTML = [
      {
        label: selCenter ? '선택 공공 거점' : '연계 공공 거점',
        value: selCenter ? selCenter.shortName : `${state.data.centers.length}개소`,
        sub: selCenter ? `${selCenter.region} · ${selCenter.typeLabel}` : '송파4 · 분당 · 일산',
      },
      {
        label: '현행 유효 강좌',
        value: `${totalActiveCourses.toLocaleString('ko-KR')}건`,
        sub: selCenter ? '만료·폐강 0건 검증' : `전수 검색 + 56건 큐레이션`,
      },
      {
        label: '주의·휴관 공지',
        value: `${alertCount}건`,
        sub: state.scenario === 'normal' ? `총 ${filteredNotices.length}건 공지 감시` : '데모 Plan B 트리거 활성',
      },
      {
        label: '온라인 강습 홈트',
        value: `${totalVideos}편`,
        sub: `PK 15119388 (${state.data.videos.length}편 탑재)`,
      },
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
    const activeId =
      state.selectedCenterId !== 'all'
        ? state.selectedCenterId
        : state.mapSelectedCenterId || (state.data.centers[0] && state.data.centers[0].id);

    layer.innerHTML = state.data.centers
      .map((c) => {
        const st = getFacilityLiveStatus(c);
        const isSelected = c.id === activeId;
        const isDimmed = state.selectedCenterId !== 'all' && state.selectedCenterId !== c.id;
        const pinTitle = c.shortName || c.name;
        const labelW = 168;
        const rx = c.mapX - labelW / 2;
        const ry = c.mapY - 22;

        return `
          <g class="map-pin-group ${isSelected ? 'selected' : ''}" data-center-id="${escHtml(c.id)}" opacity="${isDimmed ? 0.48 : 1}" role="button" tabindex="0" aria-label="${escHtml(c.name)} 상태 ${escHtml(st.label)}">
            <rect class="pin-card-rect" x="${rx}" y="${ry}" width="${labelW}" height="42" rx="10"
              fill="${isSelected ? '#003366' : '#FFFFFF'}"
              stroke="${isSelected ? '#0095D9' : st.color}"
              stroke-width="${isSelected ? 2.6 : 1.8}"
              filter="url(#pinShadow)"/>
            <circle cx="${rx + 15}" cy="${ry + 21}" r="6" fill="${st.color}"/>
            <text x="${rx + 27}" y="${ry + 18}" font-size="11.5" font-weight="800" fill="${isSelected ? '#FFFFFF' : '#0F172A'}">${escHtml(pinTitle)}</text>
            <text x="${rx + 27}" y="${ry + 33}" font-size="10" font-weight="700" fill="${isSelected ? '#BAE6FD' : '#475569'}">${st.code === 'closed' ? '임시휴관 · 0' : `예상혼잡 ${st.scoreDisplay} · ${st.label}`}</text>
          </g>`;
      })
      .join('');

    layer.querySelectorAll('.map-pin-group').forEach((g) => {
      const activatePin = () => {
        const id = g.getAttribute('data-center-id');
        // Reverse-sync global center selector when clicking a map pin!
        setGlobalCenter(id, true);
      };
      g.addEventListener('click', activatePin);
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activatePin();
        }
      });
    });
  }

  function renderFacilityDrawer() {
    const drawer = document.getElementById('facility-detail-drawer');
    const center = getCenterById(state.selectedCenterId !== 'all' ? state.selectedCenterId : state.mapSelectedCenterId);
    if (!drawer || !center) return;

    const st = getFacilityLiveStatus(center);
    const activeCount = Number(
      center.summaryStats.active_courses || state.data.coursesIndex.filter((c) => c.centerKey === center._key).length
    );

    drawer.innerHTML = `
      <div class="drawer-top">
        <div>
          <div class="drawer-title-row">
            <h4 class="drawer-title">${escHtml(center.name)}</h4>
            <span class="${st.pill}">${escHtml(st.label)}</span>
            <span class="pill-navy">${escHtml(center.regionFull || center.region)} · ${escHtml(center.typeLabel)}</span>
          </div>
          <p class="drawer-addr">${escHtml(center.address)} · ☎ ${escHtml(center.phone || '02-2180-3772')} · PK <code>${escHtml(center.datasetPks.slice(0, 2).join(', '))}</code></p>
        </div>
        <div class="drawer-actions">
          <button type="button" class="btn-outline-cyan btn-sm" id="drawer-btn-courses">이 거점 강좌 매칭 →</button>
          ${state.selectedCenterId !== 'all' ? `<button type="button" class="btn-ghost btn-sm" id="drawer-btn-all">전체 거점 보기</button>` : ''}
          ${st.code === 'closed' || st.code === 'warn' || st.code === 'peak' ? `<button type="button" class="btn-primary btn-sm" id="drawer-btn-planb">Plan B 전환</button>` : ''}
        </div>
      </div>
      <div class="drawer-metrics">
        <div class="drawer-metric-box">
          <span>12:00 예상혼잡(DCI)</span>
          <strong class="tabular">${st.code === 'closed' ? '휴관 (0.0)' : `${st.scoreDisplay} / 100 (${st.label})`}</strong>
        </div>
        <div class="drawer-metric-box">
          <span>운영 시간</span>
          <strong>${escHtml(center.hours.split('/')[0].trim())}</strong>
        </div>
        <div class="drawer-metric-box">
          <span>현행 유효 강좌</span>
          <strong class="tabular">${activeCount.toLocaleString('ko-KR')}개 강좌</strong>
        </div>
        <div class="drawer-metric-box">
          <span>현장 운영 판정</span>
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
        state.coach.regionFilter = null;
        state.coach.queryMode = 'filter';
        syncCoachFormInputs();
        switchTab('ai-coach');
      };
    }
    const btnAll = document.getElementById('drawer-btn-all');
    if (btnAll) btnAll.onclick = () => setGlobalCenter('all', true);
    const btnPlanB = document.getElementById('drawer-btn-planb');
    if (btnPlanB) btnPlanB.onclick = () => switchTab('plan-b');
  }

  function getEffectiveNotices() {
    const scKey = SCENARIO_TO_DATA_KEY[state.scenario] || 'normal';
    const triggered = state.data.notices.filter((n) => n.scenarioMode === scKey && scKey !== 'normal');
    const always = state.data.notices.filter((n) => n.scenarioMode === 'always');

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
    const expandWrap = document.getElementById('notice-expand-wrap');
    const expandBtn = document.getElementById('btn-toggle-all-notices');
    const totalBadge = document.getElementById('notice-total-badge');
    if (!container) return;

    let list = getEffectiveNotices();
    if (state.selectedCenterId !== 'all') {
      const selCenter = getCenterById(state.selectedCenterId);
      if (selCenter) {
        const filtered = list.filter((n) => n.centerKey === selCenter._key || n.isSimulation);
        if (filtered.length > 0) list = filtered;
      }
    }
    if (state.noticeCategory !== 'all') {
      list = list.filter((n) => n.category === state.noticeCategory || n.category.includes(state.noticeCategory));
    }

    if (totalBadge) totalBadge.textContent = `표시 ${list.length}건`;

    if (list.length === 0) {
      container.innerHTML = `<div class="notice-item"><p class="notice-summary">선택한 거점·유형 조건에 해당하는 공지사항이 없습니다.</p></div>`;
      if (expandWrap) expandWrap.classList.add('hidden');
      return;
    }

    const visibleList = state.showAllNotices ? list : list.slice(0, 6);
    container.classList.toggle('expanded', state.showAllNotices);

    container.innerHTML = visibleList
      .map((n) => {
        const sevPill =
          n.severity === 'critical'
            ? '<span class="pill-red">긴급 · 휴관점검</span>'
            : n.severity === 'warning'
              ? '<span class="pill-orange">주의 · 통제</span>'
              : '<span class="pill-cyan">안내 · 변경</span>';

        const provenancePill = n.isSimulation
          ? '<span class="pill-sim">[시뮬레이션]</span>'
          : '<span class="pill-green">기관 실공지</span>';

        let ctaHtml = '';
        if (n.planBTrigger) {
          ctaHtml = `<button type="button" class="btn-notice-act" data-jump-tab="plan-b">Plan B 전환 →</button>`;
        } else if (n.category === '운영변경') {
          ctaHtml = `<a href="${escHtml(n.sourceUrl)}" target="_blank" rel="noopener noreferrer" class="btn-notice-ext">공식 원문 확인 ↗</a>`;
        } else if (n.category.includes('접수') || n.category.includes('할인')) {
          ctaHtml = `<button type="button" class="btn-notice-act" data-jump-tab="ai-coach">맞춤 강좌 보기 →</button>`;
        } else {
          ctaHtml = `<button type="button" class="btn-notice-act" data-jump-tab="heatmap">혼잡도 확인 →</button>`;
        }

        const extLinkHtml =
          n.verifiedReal && n.category !== '운영변경'
            ? `<a href="${escHtml(n.sourceUrl)}" target="_blank" rel="noopener noreferrer" class="btn-notice-ext">공식 원문 ↗</a>`
            : '';

        return `
          <article class="notice-item sev-${escHtml(n.severity)}">
            <div class="notice-item-top">
              <div class="notice-badges">
                ${provenancePill}
                ${sevPill}
                <span class="pill-navy">${escHtml(n.centerName)}</span>
                <span class="pk-code">PK ${escHtml(n.sourcePk)}</span>
              </div>
              <span class="notice-meta">${escHtml(n.date)}</span>
            </div>
            <h4 class="notice-title">${escHtml(n.title)}</h4>
            <p class="notice-summary">${escHtml(n.summary)}</p>
            ${
              n.body
                ? `<details class="notice-body-details">
                     <summary>상세 안내 본문 펼치기 (${n.isSimulation ? '시뮬레이션 예시' : '공식 게시판 요약'})</summary>
                     <p>${escHtml(n.body)}</p>
                   </details>`
                : ''
            }
            <div class="notice-footer">
              <span class="notice-action-text">💡 ${escHtml(n.action)}</span>
              <div class="notice-cta-group">
                ${extLinkHtml}
                ${ctaHtml}
              </div>
            </div>
          </article>`;
      })
      .join('');

    container.querySelectorAll('.btn-notice-act').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-jump-tab')));
    });

    if (expandWrap && expandBtn) {
      if (list.length > 6) {
        expandWrap.classList.remove('hidden');
        expandBtn.textContent = state.showAllNotices
          ? `공지 접기 (상위 6건만 보기)`
          : `전체 공지 보기 (${list.length}건 모두 펼치기)`;
      } else {
        expandWrap.classList.add('hidden');
      }
    }
  }

  /* =========================================================================
     VIEW 2 Renderer: Demand Congestion Heatmap, Action Insights, Trend Chart
     ========================================================================= */
  function renderHeatmapView() {
    const table = document.getElementById('heatmap-table');
    if (!table || state.data.centers.length === 0) return;

    // Update legend dynamically from utilization.json thresholds
    const th = state.data.dciThresholds;
    const legendEl = document.getElementById('heatmap-legend');
    if (legendEl) {
      legendEl.innerHTML = `
        <span class="hm-leg hm-low">0~${th.free_max} 여유</span>
        <span class="hm-leg hm-mid">${(th.free_max + 0.1).toFixed(0)}~${th.normal_max} 보통</span>
        <span class="hm-leg hm-high">${(th.normal_max + 0.1).toFixed(0)}~${th.busy_max} 혼잡</span>
        <span class="hm-leg hm-peak">${th.very_busy_min.toFixed(1)}+ 매우혼잡</span>`;
    }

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
        const isHighlighted = state.selectedCenterId !== 'all' && state.selectedCenterId === c.id;
        const cells = HOURS.map((h) => {
          const info = getHourCongestion(c, h);
          const isSelected =
            state.selectedHeatmapCell &&
            state.selectedHeatmapCell.centerId === c.id &&
            state.selectedHeatmapCell.hour === h;

          // Display rounded integer in compact cell, BUT color class & data-grade strictly follow exact unrounded scoreRaw!
          const displayNum = info.closed ? '휴관' : info.scoreRaw.toFixed(0);
          return `<td class="hm-cell ${info.cls} ${isSelected ? 'selected' : ''}" data-center-id="${escHtml(c.id)}" data-hour="${h}" data-dci="${info.scoreDisplay}" data-grade="${escHtml(info.level)}" title="${escHtml(c.name)} ${h}:00 예상혼잡 ${info.closed ? '휴관' : `${info.scoreDisplay}점 (${info.level})`}">${displayNum}</td>`;
        }).join('');

        return `
          <tr class="${isHighlighted ? 'hm-row-highlighted' : ''}">
            <th class="hm-row-header">
              <strong>${escHtml(c.name)}</strong>
              <span style="display:block;font-size:0.68rem;color:#64748B;font-weight:600;">${escHtml(c.region)} · ${escHtml(c.typeLabel)}</span>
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
    const slotKey = hourToTimeSlot(hour);

    // Find nearest calmer hour on the same facility for actionable peak-shift insight
    let shiftInsightHtml = '';
    if (info.closed) {
      shiftInsightHtml = `<span class="inspector-shift-pill" style="background:#FEE2E2;border-color:#FCA5A5;color:#991B1B;">🚫 임시 휴관 시간대 — Plan B 30분 홈트 또는 인근 올림픽스포츠센터 이용 권장</span>`;
    } else {
      const otherHours = HOURS.filter((h) => h !== hour && h >= 7 && h <= 21)
        .map((h) => ({ hour: h, ...getHourCongestion(center, h) }))
        .filter((x) => !x.closed && x.scoreRaw <= info.scoreRaw - 8)
        .sort((a, b) => {
          // Prefer low score while staying reasonably close in time
          const aPen = a.scoreRaw + Math.abs(a.hour - hour) * 1.4;
          const bPen = b.scoreRaw + Math.abs(b.hour - hour) * 1.4;
          return aPen - bPen;
        });

      if (otherHours.length > 0 && info.scoreRaw >= 55) {
        const best = otherHours[0];
        const delta = (info.scoreRaw - best.scoreRaw).toFixed(1);
        shiftInsightHtml = `<span class="inspector-shift-pill">💡 여유 시간대 이동 인사이트: ${hour}시(${info.scoreDisplay}) → <strong>${String(best.hour).padStart(2, '0')}시(${best.scoreDisplay}·${best.level})</strong> 이동 시 혼잡 <strong>-${delta}점 절감</strong></span>`;
      } else {
        shiftInsightHtml = `<span class="inspector-shift-pill">✅ 지금 선택하신 ${hour}시(${info.scoreDisplay}점·${info.level})는 해당 거점에서 쾌적하게 이용 가능한 시간대입니다.</span>`;
      }
    }

    // Actual courses from courses_index.json matching this center and hour!
    const slotCourses = state.data.coursesIndex.filter(
      (c) => c.centerKey === center._key && c.startHour === hour
    );
    const nearCourses =
      slotCourses.length > 0
        ? slotCourses
        : state.data.coursesIndex.filter((c) => c.centerKey === center._key && Math.abs(c.startHour - hour) <= 1);
    const previewCourses = nearCourses.slice(0, 5);

    box.innerHTML = `
      <div class="inspector-top-row">
        <div class="inspector-left">
          <span class="pill-navy">선택 시간대 DCI 분해</span>
          <strong>${escHtml(center.name)} · ${hourLabel}</strong>
          <span class="${info.pill}">
            ${info.closed ? '임시 휴관' : `예상혼잡 ${info.scoreDisplay}점 (${info.level})`}
          </span>
        </div>
        <div class="inspector-bars tabular">
          <span>① 월·일 이용추세(45%): <strong>${info.trendScore}</strong></span>
          <span>② 강좌정원 밀집(40%): <strong>${info.courseDensity}</strong> (${info.coursesCount}강좌 · 정원 ${info.slotCapacity.toLocaleString('ko-KR')}명)</span>
          <span>③ 기상유입 가중(15%): <strong>${info.weatherWeight}</strong></span>
        </div>
      </div>
      <div class="inspector-insight-row">
        ${shiftInsightHtml}
        <button type="button" class="btn-outline-cyan btn-sm" id="btn-inspector-jump-courses">이 시간대 강좌 바로 보기 →</button>
      </div>
      <div class="inspector-courses-list">
        <span style="font-size:0.74rem;font-weight:800;color:#475569;align-self:center;">실측 개설강좌(${nearCourses.length}건 중 최대 5건):</span>
        ${
          previewCourses.length > 0
            ? previewCourses
                .map(
                  (c) => `<a href="${escHtml(c.registerUrl)}" target="_blank" rel="noopener noreferrer" class="inspector-course-chip" title="${escHtml(c.days)} ${escHtml(c.timeRange)}">
                    <span>${escHtml(c.sport)}</span> · <span>${escHtml(c.name.slice(0, 18))}${c.name.length > 18 ? '…' : ''}</span> <small class="tabular" style="color:#007BB5;">${formatKRW(c.fee)}</small> ↗
                  </a>`
                )
                .join('')
            : `<span style="font-size:0.75rem;color:#64748B;">해당 시각 정규 강좌 없음 (자유이용·대관 전용 시간대)</span>`
        }
      </div>`;

    const jumpBtn = document.getElementById('btn-inspector-jump-courses');
    if (jumpBtn) {
      jumpBtn.onclick = () => {
        state.coach.center = center.id;
        state.coach.regionFilter = null;
        state.coach.time = slotKey;
        state.coach.query = '';
        state.coach.queryMode = 'filter';
        state.coach.requiredSports = [];
        state.coach.excludedSports = [];
        document.getElementById('ai-nl-query').value = '';
        syncCoachFormInputs();
        switchTab('ai-coach');
      };
    }
  }

  function renderMonthlyTrendSvg() {
    const wrap = document.getElementById('monthly-trend-chart');
    const titleEl = document.getElementById('trend-card-title');
    const subEl = document.getElementById('trend-card-subtitle');
    const legendEl = document.getElementById('trend-legend');
    if (!wrap) return;

    const util = state.data.utilization;
    const mArr = (util && util.monthly_series) || [];
    const prov = (util && util.monthly_series_provenance) || {};
    const dropSummary = (util && util.tennis_drop_metrics && util.tennis_drop_metrics.summary_ko) || '일일입장 기준 -67.6% (월회원 포함 전체 -65.9%)';
    const months = mArr.length === 12 ? mArr.map((r) => r.label) : ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월'];

    const normalizeToIndex = (vals, ceiling = 94) => {
      const max = Math.max(...vals, 1);
      return vals.map((v) => Math.round((v / max) * ceiling));
    };

    const selCenter = state.selectedCenterId !== 'all' ? getCenterById(state.selectedCenterId) : null;
    const tennisSeries = mArr.length === 12 ? normalizeToIndex(mArr.map((r) => Number(r.olympic_tennis || 0)), 94) : [38, 42, 95, 86, 94, 88, 62, 58, 34, 92, 74, 44];
    const indoorSeries = mArr.length === 12 ? normalizeToIndex(mArr.map((r) => Number(r.olympic_sports || 0)), 95) : [82, 79, 86, 88, 91, 93, 96, 98, 90, 87, 85, 81];
    const gyeonggiSeries = mArr.length === 12 ? normalizeToIndex(mArr.map((r) => Number(r.bundang || 0) + Number(r.ilsan || 0)), 79) : [74, 72, 80, 84, 86, 89, 91, 92, 85, 83, 80, 76];

    let focusedSeries = null;
    if (selCenter && mArr.length === 12) {
      focusedSeries = normalizeToIndex(mArr.map((r) => Number(r[selCenter._key] || 0)), 94);
      const pInfo = prov[selCenter._key] || {};
      const isEmp = pInfo.data_provenance === 'empirical_csv_15133891';
      if (titleEl) titleEl.textContent = `12개월 이용 추세 — ${selCenter.name} 집중 분석`;
      if (subEl) subEl.textContent = `${pInfo.provenance_label || '계절성 이용 추세'}${isEmp ? ` · ${dropSummary}` : ' (비교선: 올림픽테니스장 실측 PK 15133891)'}`;
      if (legendEl) {
        legendEl.innerHTML = `
          <span><i class="line-swatch sw-navy"></i>${escHtml(selCenter.shortName)} (${isEmp ? '공공데이터 실측' : '계절 추정 모델'})</span>
          ${!isEmp ? `<span><i class="line-swatch sw-cyan"></i>올림픽테니스장(실측 비교)</span>` : ''}`;
      }
    } else {
      if (titleEl) titleEl.textContent = '12개월 시설 이용 추세 (테니스장 실측 vs 5개소 계절 추정)';
      if (subEl) subEl.textContent = `올림픽테니스장: 공공데이터 실측(PK 15133891, ${dropSummary}) / 타 5개소: 강좌규모 기반 계절 추정 모델`;
      if (legendEl) {
        legendEl.innerHTML = `
          <span><i class="line-swatch sw-cyan"></i>올림픽테니스장(공공데이터 실측)</span>
          <span><i class="line-swatch sw-navy"></i>실내 스포츠·수영(계절 추정)</span>
          <span><i class="line-swatch sw-orange"></i>분당·일산 권역(계절 추정)</span>`;
      }
    }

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

    const pMain = toPts(focusedSeries || indoorSeries);
    const pTennis = toPts(tennisSeries);
    const pGyeonggi = toPts(gyeonggiSeries);
    const areaPath = `${ptsToPath(pMain)} L${pMain[11][0].toFixed(1)},${(padT + plotH).toFixed(1)} L${pMain[0][0].toFixed(1)},${(padT + plotH).toFixed(1)} Z`;
    const septPt = pTennis[8];

    wrap.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" width="100%" height="166" role="img" aria-label="12개월 공공 스포츠시설 이용 추세 차트">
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
        <path d="${ptsToPath(pMain)}" fill="none" stroke="#003366" stroke-width="2.6" stroke-linejoin="round"/>
        ${
          !selCenter || selCenter._key !== 'olympic_tennis'
            ? `<path d="${ptsToPath(pTennis)}" fill="none" stroke="#0095D9" stroke-width="2.4" stroke-linejoin="round"/>
               ${pTennis.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="2.9" fill="#0095D9"/>`).join('')}`
            : ''
        }
        ${
          !selCenter
            ? `<path d="${ptsToPath(pGyeonggi)}" fill="none" stroke="#F39800" stroke-width="2.1" stroke-dasharray="5 3" stroke-linejoin="round"/>`
            : ''
        }
        ${pMain.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="3" fill="#003366"/>`).join('')}
        <g transform="translate(${Math.min(W - 236, Math.max(40, septPt[0] - 110))}, ${Math.min(H - 50, septPt[1] + 5)})">
          <rect width="232" height="20" rx="5" fill="#FEF3DC" stroke="#F39800" stroke-width="1"/>
          <text x="116" y="13.5" text-anchor="middle" font-size="9" font-weight="800" fill="#9A3412">15133891 실측: 일일 -67.6% (전체 -65.9%)</text>
        </g>
      </svg>`;
  }

  function renderGoldenTimes() {
    const listEl = document.getElementById('golden-time-list');
    const titleEl = document.getElementById('golden-card-title');
    if (!listEl) return;

    const scKey = SCENARIO_TO_DATA_KEY[state.scenario] || 'normal';
    const util = state.data.utilization;
    const selCenter = state.selectedCenterId !== 'all' ? getCenterById(state.selectedCenterId) : null;

    let top3 = [];
    if (selCenter) {
      if (titleEl) titleEl.textContent = `${selCenter.shortName} 여유 골든타임 TOP 3`;
      top3 = HOURS.filter((h) => h >= 7 && h <= 21)
        .map((h) => {
          const info = getHourCongestion(selCenter, h);
          return {
            center_id: selCenter.id,
            center_name: selCenter.name,
            region: selCenter.region,
            hour: h,
            time_range: `${String(h).padStart(2, '0')}:00~${String(h + 1).padStart(2, '0')}:00`,
            dci_score: info.scoreRaw,
            level: info.level,
            closed: info.closed,
          };
        })
        .filter((x) => !x.closed)
        .sort((a, b) => a.dci_score - b.dci_score)
        .slice(0, 3);
    } else {
      if (titleEl) titleEl.textContent = '오늘 가장 여유로운 골든타임 TOP 3';
      top3 = ((util && util.golden_times && util.golden_times[scKey]) || []).slice(0, 3);
    }

    if (top3.length === 0) {
      listEl.innerHTML = `<div class="golden-item"><div class="golden-info"><strong>선택 거점이 현재 휴관 상태입니다.</strong><span>Plan B 30분 대체 홈트 또는 인근 정상 거점을 이용해 보세요.</span></div></div>`;
      return;
    }

    listEl.innerHTML = top3
      .map(
        (g, idx) => `
        <div class="golden-item">
          <span class="golden-rank">${idx + 1}</span>
          <div class="golden-info">
            <strong>${escHtml(g.center_name)} · ${escHtml(g.time_range)}</strong>
            <span>예상혼잡 ${Number(g.dci_score).toFixed(1)}점 (${escHtml(g.level)}) · ${escHtml(g.region)} 권역</span>
          </div>
          <button type="button" class="btn-outline-cyan btn-sm" data-golden-center="${escHtml(g.center_id)}" data-golden-hour="${Number(g.hour)}">강좌 보기</button>
        </div>`
      )
      .join('');

    listEl.querySelectorAll('[data-golden-center]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.getAttribute('data-golden-center');
        const hr = Number(btn.getAttribute('data-golden-hour'));
        state.coach.center = cid;
        state.coach.regionFilter = null;
        state.coach.time = hourToTimeSlot(hr);
        state.coach.query = '';
        state.coach.queryMode = 'filter';
        state.coach.requiredSports = [];
        state.coach.excludedSports = [];
        document.getElementById('ai-nl-query').value = '';
        syncCoachFormInputs();
        switchTab('ai-coach');
      });
    });
  }

  /* =========================================================================
     VIEW 3: Full 2,275-Course Korean NL Parser & Precision Hybrid Matcher
     ========================================================================= */
  const SPORT_RULES = [
    { canonical: '수영', patterns: ['자유수영', '수영', '접영', '배영', '평영', '생존수영', '아티스틱'] },
    { canonical: '아쿠아', patterns: ['아쿠아로빅', '아쿠아워킹', '아쿠아테크', '아쿠아'] },
    { canonical: '요가', patterns: ['요가'] },
    { canonical: '필라테스', patterns: ['기구필라테스', '필라테스'] },
    { canonical: '헬스', patterns: ['헬스', '웨이트', '피트니스', '바디트레이닝', '바디 트레이닝', '바디펌프', '헬스pt', '서킷핏'] },
    { canonical: '골프', patterns: ['골프'] },
    { canonical: '테니스', patterns: ['테니스'] },
    { canonical: '축구', patterns: ['실내축구', '축구', '풋살'] },
    { canonical: '배드민턴', patterns: ['배드민턴'] },
    { canonical: '농구', patterns: ['농구'] },
    { canonical: '탁구', patterns: ['탁구'] },
    { canonical: '스쿼시', patterns: ['스쿼시'] },
    { canonical: '발레핏', patterns: ['발레핏', '발레'] },
    { canonical: '라인댄스', patterns: ['라인댄스', '실버라인댄스'] },
    { canonical: '댄스', patterns: ['줌바', '에어로빅', '댄스로빅', '댄스스포츠', '방송댄스', '벨리댄스', '재즈댄스', '댄스'] },
    { canonical: '스피닝', patterns: ['스피닝', '로드사이클', '사이클'] },
    { canonical: '검도', patterns: ['검도'] },
    { canonical: '당구', patterns: ['당구'] },
    { canonical: '스케이트', patterns: ['스케이트', '인라인'] },
    { canonical: '워킹', patterns: ['노르딕', '워킹', '러닝', '걷기'] },
    { canonical: '재활', patterns: ['재활', '허리', '척추', '바른자세', '체형교정', 'snpe', '스트레칭'] },
    { canonical: '트램폴린', patterns: ['트램폴린', '점핑'] },
    { canonical: '승마', patterns: ['승마'] },
  ];

  function courseMatchesSportCanonical(course, canonical, isExclusion = false) {
    const s = `${course.sport} ${course.name}`.toLowerCase();
    switch (canonical) {
      case '수영':
        return isExclusion
          ? /(수영|생존수영|아티스틱|수구|아쿠아)/.test(s)
          : /(수영|생존수영|아티스틱|수구)/.test(s);
      case '아쿠아':
        return /아쿠아/.test(s);
      case '요가':
        return /요가/.test(s);
      case '필라테스':
        return /필라테스/.test(s);
      case '헬스':
        return /(헬스|바디 트레이닝|바디슬림|바디컨트롤|바디펌프|서킷핏|trx|hiit)/.test(s);
      case '골프':
        return /골프/.test(s);
      case '테니스':
        return /테니스/.test(s);
      case '축구':
        return /(축구|풋살)/.test(s);
      case '배드민턴':
        return /배드민턴/.test(s);
      case '농구':
        return /농구/.test(s);
      case '탁구':
        return /탁구/.test(s);
      case '스쿼시':
        return /스쿼시/.test(s);
      case '발레핏':
        return /발레/.test(s);
      case '라인댄스':
        return /라인댄스/.test(s);
      case '댄스':
        return /(댄스|줌바|에어로빅|로빅|벨리|재즈)/.test(s);
      case '스피닝':
        return /(스피닝|사이클)/.test(s);
      case '검도':
        return /검도/.test(s);
      case '당구':
        return /당구/.test(s);
      case '스케이트':
        return /(스케이트|인라인)/.test(s);
      case '워킹':
        return /(워킹|노르딕|러닝)/.test(s);
      case '재활':
        return /(snpe|s\.n\.p\.e|바른자세|필라테스|요가|스트레칭|재활|체형)/.test(s);
      case '트램폴린':
        return /(트램폴린|점핑)/.test(s);
      case '승마':
        return /승마/.test(s);
      default:
        return s.includes(canonical.toLowerCase());
    }
  }

  function parseKoreanQuery(rawQuery) {
    const qRaw = (rawQuery || '').trim();
    if (!qRaw) {
      state.coach.feedbackMsg = '검색어를 입력해 주세요. 예: "분당 퇴근 후 요가 8만원 이하" 또는 "수영 말고 허리 재활 운동 추천"';
      state.coach.feedbackWarn = true;
      renderCoachFeedback();
      return false;
    }

    // ZERO STATE BLEED: reset every NL-controlled dimension before parsing the new query!
    const parsed = {
      query: qRaw,
      age: '2030',
      grade: '3등급',
      goal: 'all',
      time: 'all',
      center: 'all',
      regionFilter: null,
      budget: 300000, // Unlimited unless explicitly stated!
      budgetExplicit: false,
      excludedSports: [],
      requiredSports: [],
      wantWeekend: false,
      wantWomenOnly: false,
      wantBeginner: false,
      wantFreeSwim: false,
      queryMode: 'nl',
      outOfDomain: false,
      parsedTags: [],
    };

    let working = qRaw.toLowerCase();
    let recognizedAny = false;

    // 1. Negation Extraction FIRST ("수영 말고", "수영 제외", "수영 빼고")
    const negRegex = /([가-힣a-z0-9]+)\s*(?:은|는|이|가)?\s*(말고|제외|빼고|말구|없이|안\s*하)/g;
    working = working.replace(negRegex, (full, word) => {
      for (const rule of SPORT_RULES) {
        if (rule.patterns.some((p) => word.includes(p.toLowerCase()) || p.toLowerCase().includes(word))) {
          if (!parsed.excludedSports.includes(rule.canonical)) {
            parsed.excludedSports.push(rule.canonical);
            parsed.parsedTags.push(`제외: ${rule.canonical}`);
            recognizedAny = true;
          }
          break;
        }
      }
      return ' ';
    });

    // 2. Specific Facility vs Generic Region (Specific FIRST!)
    if (/올림픽수영장|올팍수영장/.test(working)) {
      parsed.center = 'olympic_pool';
      parsed.parsedTags.push('거점: 올림픽수영장');
      recognizedAny = true;
    } else if (/올림픽테니스장|올팍테니스장/.test(working)) {
      parsed.center = 'olympic_tennis';
      parsed.parsedTags.push('거점: 올림픽테니스장');
      recognizedAny = true;
    } else if (/올팍축구장|올림픽축구장/.test(working)) {
      parsed.center = 'olpark_soccer';
      parsed.parsedTags.push('거점: 올팍축구장');
      recognizedAny = true;
    } else if (/올림픽스포츠센터/.test(working)) {
      parsed.center = 'olympic_sports';
      parsed.parsedTags.push('거점: 올림픽스포츠센터');
      recognizedAny = true;
    } else if (/분당|성남|수내/.test(working)) {
      parsed.center = 'bundang';
      parsed.parsedTags.push('거점: 분당센터');
      recognizedAny = true;
    } else if (/일산|고양|대화|주엽/.test(working)) {
      parsed.center = 'ilsan';
      parsed.parsedTags.push('거점: 일산센터');
      recognizedAny = true;
    } else if (/송파|잠실|방이|올림픽공원|올팍/.test(working)) {
      parsed.regionFilter = '송파';
      parsed.parsedTags.push('권역: 서울 송파(4시설)');
      recognizedAny = true;
    }

    // 3. Age & Fitness100 Grade (do NOT force morning time for senior!)
    if (/어린이|초등|유아|키즈|아이|자녀|주니어|유소년|방학/.test(working)) {
      parsed.age = 'kids';
      parsed.grade = '참가';
      parsed.goal = '어린이체능';
      parsed.parsedTags.push('대상: 어린이·초등');
      recognizedAny = true;
    } else if (/시니어|어르신|노인|60대|70대|실버/.test(working)) {
      parsed.age = 'senior';
      parsed.grade = '시니어';
      parsed.parsedTags.push('대상: 시니어(관절안전)');
      recognizedAny = true;
    } else if (/중장년|40대|50대/.test(working)) {
      parsed.age = '4050';
      recognizedAny = true;
    } else if (/직장인|청년|20대|30대|성인/.test(working)) {
      parsed.age = '2030';
      recognizedAny = true;
    }

    if (/1등급/.test(working)) { parsed.grade = '1등급'; recognizedAny = true; }
    else if (/2등급/.test(working)) { parsed.grade = '2등급'; recognizedAny = true; }
    else if (/3등급/.test(working)) { parsed.grade = '3등급'; recognizedAny = true; }
    else if (/참가/.test(working)) { parsed.grade = '참가'; recognizedAny = true; }

    // 4. Time Window & Weekend
    if (/아침|새벽|오전|출근\s*전|조조/.test(working)) {
      parsed.time = 'morning';
      parsed.parsedTags.push('시간: 오전(06~12시)');
      recognizedAny = true;
    } else if (/낮|점심|오후|방과후/.test(working)) {
      parsed.time = 'afternoon';
      parsed.parsedTags.push('시간: 오후(12~18시)');
      recognizedAny = true;
    } else if (/퇴근|저녁|야간|밤/.test(working)) {
      parsed.time = 'evening';
      parsed.parsedTags.push('시간: 저녁(18~22시)');
      recognizedAny = true;
    }

    if (/주말|토요일|일요일|토일/.test(working)) {
      parsed.wantWeekend = true;
      parsed.parsedTags.push('요일: 주말(토·일)');
      recognizedAny = true;
    }

    // 5. Budget Extraction
    const budgetMatch = working.match(/(\d+(?:\.\d+)?)\s*만\s*원?/);
    if (budgetMatch) {
      const val = Math.round(Number(budgetMatch[1]) * 10000);
      parsed.budget = Math.min(300000, Math.max(20000, val));
      parsed.budgetExplicit = true;
      parsed.parsedTags.push(`예산: ${parsed.budget.toLocaleString('ko-KR')}원 이하`);
      recognizedAny = true;
    }

    // 6. Gender / Beginner / Free Swim Flags
    if (/여성|여자|맘/.test(working)) {
      parsed.wantWomenOnly = true;
      recognizedAny = true;
    }
    if (/초보|입문|기초|처음/.test(working)) {
      parsed.wantBeginner = true;
      parsed.parsedTags.push('수준: 입문·초보');
      recognizedAny = true;
    }
    if (/자유수영/.test(working)) {
      parsed.wantFreeSwim = true;
    }

    // 7. Positive Sports Matching
    for (const rule of SPORT_RULES) {
      if (parsed.excludedSports.includes(rule.canonical)) continue;
      if (rule.patterns.some((p) => working.includes(p.toLowerCase()))) {
        if (!parsed.requiredSports.includes(rule.canonical)) {
          parsed.requiredSports.push(rule.canonical);
          parsed.parsedTags.push(`종목: ${rule.canonical}`);
          recognizedAny = true;
        }
      }
    }

    // Goal inference
    if (/다이어트|감량|살\s*빼|유산소/.test(working)) {
      parsed.goal = '체중감량';
      recognizedAny = true;
    } else if (/재활|허리|관절|무릎|근력|체형|교정/.test(working)) {
      parsed.goal = '근력·재활';
      recognizedAny = true;
    } else if (/심폐|지구력|스태미나/.test(working)) {
      parsed.goal = '심폐지구력';
      recognizedAny = true;
    } else if (parsed.requiredSports.includes('수영') || parsed.requiredSports.includes('아쿠아')) {
      parsed.goal = '수영입문';
    }

    // 8. Out-of-domain guard: check if nothing recognized AND no raw token matches any course
    if (!recognizedAny) {
      const tokens = working.split(/\s+/).filter((t) => t.length >= 2);
      const directHit = tokens.some((tok) =>
        state.data.coursesIndex.some((c) => `${c.sport} ${c.name} ${c.centerName}`.toLowerCase().includes(tok))
      );
      if (!directHit) {
        parsed.outOfDomain = true;
      }
    }

    Object.assign(state.coach, parsed);
    state.coach.feedbackMsg = parsed.outOfDomain
      ? `입력하신 "${qRaw}"에서 공공 스포츠 강좌 관련 키워드를 찾지 못했습니다.`
      : parsed.parsedTags.length > 0
        ? `인식된 조건 → ${parsed.parsedTags.join(' · ')}`
        : `"${qRaw}" 조건으로 2,275건 현행 강좌를 검색했습니다.`;
    state.coach.feedbackWarn = parsed.outOfDomain;

    syncCoachFormInputs();
    renderCoachFeedback();
    return true;
  }

  function renderCoachFeedback() {
    const el = document.getElementById('coach-query-feedback');
    if (!el) return;
    if (!state.coach.feedbackMsg) {
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    el.classList.toggle('warn', Boolean(state.coach.feedbackWarn));
    el.textContent = state.coach.feedbackMsg;
  }

  function syncCoachFormInputs() {
    document.getElementById('coach-age').value = state.coach.age;
    document.getElementById('coach-grade').value = state.coach.grade;
    document.getElementById('coach-goal').value = state.coach.goal;
    document.getElementById('coach-time').value = state.coach.time;
    document.getElementById('coach-center').value = state.coach.center;
    const sliderVal = Math.min(300000, Math.max(40000, state.coach.budget));
    document.getElementById('coach-budget').value = String(sliderVal);
    document.getElementById('coach-budget-val').textContent =
      state.coach.budget >= 300000 ? '예산 무제한' : `${state.coach.budget.toLocaleString('ko-KR')}원 이하`;
  }

  function scoreCandidateCourse(course, isRelaxed) {
    let score = isRelaxed ? 55 : 68;
    const cName = course.name.toLowerCase();
    const cSport = course.sport.toLowerCase();

    // Direct sport match bonus
    if (state.coach.requiredSports.length > 0) {
      const hit = state.coach.requiredSports.some((s) => courseMatchesSportCanonical(course, s));
      if (hit) score += 14;
      if (state.coach.requiredSports.some((s) => cSport.includes(s.toLowerCase()))) score += 5;
    }

    // Free swim exact bonus (prefer 월자유수영 / 수영 over 수구)
    if (state.coach.wantFreeSwim) {
      if (cSport === '수영' && cName.includes('자유수영')) score += 16;
      else if (cName.includes('자유수영')) score += 6;
      if (cSport === '수구') score -= 14;
    }

    // Exact query token bonus (e.g. 아쿠아로빅 over 아쿠아워킹)
    const qLower = (state.coach.query || '').toLowerCase();
    if (qLower && cSport.length >= 2 && qLower.includes(cSport)) score += 6;

    // Beginner preference
    if (state.coach.wantBeginner && /(초보|입문|기초|신기초|처음)/.test(cName)) score += 7;

    // Fitness100 grade & goal alignment
    if (course.gradeTags.includes(state.coach.grade)) score += 5;
    if (state.coach.goal !== 'all' && course.goals.includes(state.coach.goal)) score += 6;

    // Mixed-gender preference unless user asked for women-only (prevents women-only monopolizing #1-#2)
    if (course.isWomenOnly && !state.coach.wantWomenOnly) score -= 12;
    if (course.isWomenOnly && state.coach.wantWomenOnly) score += 8;

    // Budget value efficiency
    if (course.fee <= state.coach.budget) {
      score += 4;
      if (state.coach.budgetExplicit && course.fee <= state.coach.budget * 0.85) score += 2;
    } else {
      score -= 10;
    }

    // Time alignment bonus
    if (state.coach.time !== 'all' && course.timeSlot === state.coach.time) score += 6;
    if (state.coach.wantWeekend && course.isWeekend) score += 7;

    // Curated / diff / capacity tie-breakers (avoid artificial 97% saturation ties!)
    if (course.diffStatus === '정원확대' || course.diffStatus === '신규개설') score += 2;
    if (course.closingRisk === '낮음') score += 2;
    if (course.isCurated) score += 1;

    // Live Scenario Propagation into Tab 3!
    if (state.scenario === 'weather' && !course.indoor) score -= 22;
    if (state.scenario === 'closure' && course.centerKey === 'olympic_pool') score -= 25;

    return Math.max(48, Math.min(96, Math.round(score)));
  }

  function buildPrescriptionReason(course, isRelaxed) {
    const budgetPart =
      state.coach.budget >= 300000
        ? `월 수강료 ${formatKRW(course.fee)}`
        : course.fee <= state.coach.budget
          ? `예산 내(${formatKRW(course.fee)}, ${(state.coach.budget - course.fee).toLocaleString('ko-KR')}원 여유)`
          : `예산 인접(${formatKRW(course.fee)})`;
    const slotLabel = course.timeSlot === 'morning' ? '오전' : course.timeSlot === 'afternoon' ? '오후' : '저녁';
    const genderNote = course.isWomenOnly ? ' · 여성전용 강좌' : ' · 성인 공용';
    const gradeFocus = {
      '1등급': '고강도 체력 유지',
      '2등급': '유산소·근력 균형',
      '3등급': '기초체력·심폐 보강',
      참가: '저부담 입문 적응',
      시니어: '관절 부담 최소화·균형 강화',
    }[state.coach.grade] || '규칙적 체력 증진';

    if (isRelaxed) {
      return `조건 완화 대안 — ${course.centerName} ${course.sport}(${slotLabel} ${course.days} ${course.timeRange}, ${budgetPart}${genderNote}).`;
    }
    return `${state.coach.grade}(${gradeFocus}) 기준에 부합하는 ${course.sport}·${course.level} 강좌입니다. ${slotLabel}(${course.days} ${course.timeRange}) 운영, ${budgetPart}${genderNote}.`;
  }

  function runHybridCourseMatch() {
    const all = state.data.coursesIndex;
    const c = state.coach;

    // 0. Out-of-domain guard (e.g. "우주여행 화성탐사")
    if (c.outOfDomain) {
      const safePopular = all
        .filter((x) => !x.isKidsOnly && !x.isWomenOnly && x.fee <= 100000)
        .slice(0, 6);
      return {
        exactCount: 0,
        isZero: true,
        zeroReason: `입력하신 "${c.query}"와(과) 일치하는 공공 스포츠 강좌가 없습니다 (0건).`,
        relaxHint: '종목(수영·요가·필라테스·헬스·골프·테니스·배드민턴)이나 거점(송파·분당·일산)을 포함해 검색해 보세요.',
        results: safePopular.slice(0, 3).map((x) => ({ ...x, matchScore: null, isRelaxed: true })),
        more: [],
      };
    }

    // 1. Strict base hygiene: Age + Excluded Sports (NEVER violated!)
    const basePool = all.filter((item) => {
      if (c.age === 'kids' ? !item.isKidsOnly : item.isKidsOnly) return false;
      if (c.excludedSports.some((ex) => courseMatchesSportCanonical(item, ex, true))) return false;
      return true;
    });

    // 2. Apply all active user constraints strictly
    const applyConstraints = (pool, opts) =>
      pool.filter((item) => {
        if (opts.center && c.center !== 'all' && item.centerKey !== c.center) return false;
        if (opts.region && c.regionFilter && !item.region.includes(c.regionFilter)) return false;
        if (opts.sport && c.requiredSports.length > 0) {
          if (!c.requiredSports.some((s) => courseMatchesSportCanonical(item, s))) return false;
        }
        if (opts.goal && c.requiredSports.length === 0 && c.goal !== 'all') {
          if (!item.goals.includes(c.goal)) return false;
        }
        if (opts.time && c.time !== 'all' && item.timeSlot !== c.time) return false;
        if (opts.weekend && c.wantWeekend && !item.isWeekend) return false;
        if (opts.budget && c.budget < 300000 && item.fee > c.budget) return false;
        return true;
      });

    const exact = applyConstraints(basePool, {
      center: true,
      region: true,
      sport: true,
      goal: true,
      time: true,
      weekend: true,
      budget: true,
    });

    if (exact.length > 0) {
      const ranked = exact
        .map((item) => ({ ...item, matchScore: scoreCandidateCourse(item, false), isRelaxed: false }))
        .sort((a, b) => b.matchScore - a.matchScore || a.fee - b.fee);
      return {
        exactCount: ranked.length,
        isZero: false,
        zeroReason: '',
        relaxHint: '',
        results: ranked.slice(0, 3),
        more: ranked.slice(3, 18),
      };
    }

    // 3. Honest Zero-Match -> Progressive Transparent Relaxation (NEVER fake 95%!)
    const centerName = c.center !== 'all' ? getCenterById(c.center)?.name : c.regionFilter ? `${c.regionFilter} 권역` : '전체 거점';
    const sportText = c.requiredSports.length > 0 ? c.requiredSports.join('·') : c.goal !== 'all' ? c.goal : '선택 조건';
    const zeroReason = `${centerName} 기준 "${sportText}" 조건에 정확히 일치하는 현행 강좌가 없습니다 (0건).`;

    const relaxStages = [
      {
        label: '시간대·주말 조건을 완화한 동일 거점/종목 대안',
        opts: { center: true, region: true, sport: true, goal: true, time: false, weekend: false, budget: true },
      },
      {
        label: '예산·시간 조건을 완화한 동일 거점/종목 대안',
        opts: { center: true, region: true, sport: true, goal: true, time: false, weekend: false, budget: false },
      },
      {
        label: '타 거점(수도권 5대 거점 전체) 동일 종목 대안',
        opts: { center: false, region: false, sport: true, goal: true, time: false, weekend: false, budget: false },
      },
      {
        label: '동일 거점 내 다른 인기 강좌 대안',
        opts: { center: true, region: true, sport: false, goal: false, time: false, weekend: false, budget: true },
      },
    ];

    let relaxed = [];
    let relaxHint = '조건을 일부 완화한 유사 대안 강좌입니다.';
    for (const stage of relaxStages) {
      const found = applyConstraints(basePool, stage.opts);
      if (found.length > 0) {
        relaxed = found
          .map((item) => ({ ...item, matchScore: null, isRelaxed: true }))
          .sort((a, b) => scoreCandidateCourse(b, true) - scoreCandidateCourse(a, true) || a.fee - b.fee);
        relaxHint = `${stage.label} (${found.length}건을 찾았습니다):`;
        break;
      }
    }

    return {
      exactCount: 0,
      isZero: true,
      zeroReason,
      relaxHint,
      results: relaxed.slice(0, 3),
      more: relaxed.slice(3, 10),
    };
  }

  function renderAiCoach() {
    if (state.data.coursesIndex.length === 0) return;

    const match = runHybridCourseMatch();
    const totalIndexCount = state.data.coursesIndex.length;
    const centerLabel =
      state.coach.center !== 'all'
        ? getCenterById(state.coach.center)?.name || '선택 거점'
        : state.coach.regionFilter
          ? `${state.coach.regionFilter} 권역`
          : '수도권 5대 거점 전체';
    const exclNote = state.coach.excludedSports.length > 0 ? ` · 제외: ${state.coach.excludedSports.join(',')}` : '';

    // 1. Honest Transparent Summary Banner (NO fake "AI RAG 95% 완료" exaggeration!)
    document.getElementById('ai-rag-summary').innerHTML = `
      <div>
        <h3>국민체력100 처방 기준 + 공공데이터 전수(${totalIndexCount.toLocaleString('ko-KR')}건) 하이브리드 매칭</h3>
        <p>
          <strong>${escHtml(state.coach.grade)} · ${escHtml(centerLabel)} · ${state.coach.budget >= 300000 ? '예산 무제한' : `${state.coach.budget.toLocaleString('ko-KR')}원 이하`}${escHtml(exclNote)}</strong>
          — 정확 일치 <strong>${match.exactCount.toLocaleString('ko-KR')}건</strong>${state.scenario === 'weather' ? ' · 🌧️ 우천/PM2.5 매우나쁨(야외 강좌 감점·주의 표시)' : ''}${state.scenario === 'closure' ? ' · 🚫 올림픽수영장 휴관 반영' : ''}
        </p>
      </div>
      <span class="pill-live" style="background:rgba(255,255,255,0.18);color:#fff;border-color:rgba(255,255,255,0.35);">
        ${match.isZero ? '정확 일치 0건 · 대안 안내' : `일치 ${match.exactCount}건 · 최고 ${match.results[0]?.matchScore || 90}%`}
      </span>`;

    // 2. Zero-State Honest Notice
    const zeroBox = document.getElementById('matched-zero-state');
    if (match.isZero) {
      zeroBox.classList.remove('hidden');
      zeroBox.innerHTML = `
        <h4>⚠️ ${escHtml(match.zeroReason)}</h4>
        <p>${escHtml(match.relaxHint)}</p>`;
    } else {
      zeroBox.classList.add('hidden');
    }

    // 3. TOP 3 Cards (with register_url + bookmark button + weather warning!)
    const gridEl = document.getElementById('matched-courses-grid');
    const backups = match.more.slice(0, 3);

    gridEl.innerHTML = match.results
      .map((c, idx) => {
        const alt = backups[idx] || backups[0];
        const isSaved = state.bookmarks.includes(c.id);
        const badgeText = c.diffStatus && c.diffStatus !== '정규운영' ? c.diffStatus : `마감위험 ${c.closingRisk}`;
        const diffCls =
          badgeText.includes('높음') || badgeText.includes('마감')
            ? 'pill-orange'
            : badgeText.includes('신규')
              ? 'pill-cyan'
              : badgeText.includes('확대') || badgeText.includes('인하')
                ? 'pill-green'
                : 'pill-navy';

        const weatherWarnHtml =
          state.scenario === 'weather' && !c.indoor
            ? `<div class="course-weather-warn">🌧️ 우천·PM2.5 매우나쁨 주의 — 야외 종목(실내 대체 권장)</div>`
            : state.scenario === 'closure' && c.centerKey === 'olympic_pool'
              ? `<div class="course-weather-warn" style="background:#FEE2E2;border-color:#FCA5A5;color:#991B1B;">🚫 시뮬레이션 휴관 중 — 대체 거점·Plan B 권장</div>`
              : '';

        return `
          <article class="course-card ${idx === 0 && !c.isRelaxed ? 'rank-1' : ''}">
            <div class="course-card-top">
              <span class="match-pct" style="${c.isRelaxed ? 'background:#B45309;' : ''}">
                ${c.isRelaxed ? `조건 완화 대안 #${idx + 1}` : `${idx + 1}순위 · ${c.matchScore}% 일치`}
              </span>
              <span class="${diffCls}">${escHtml(badgeText)}</span>
            </div>
            <div class="course-center-tag">
              <span>${escHtml(c.centerName)} · ${escHtml(c.sport)}</span>
              ${c.isWomenOnly ? `<span class="pill-orange" style="font-size:0.68rem;">여성전용</span>` : ''}
            </div>
            <h4 class="course-name">${escHtml(c.name)}</h4>
            ${weatherWarnHtml}
            <div class="course-facts">
              <div class="course-fact"><span>요일·시간</span><strong>${escHtml(c.days)} ${escHtml(c.timeRange)}</strong></div>
              <div class="course-fact"><span>월 수강료</span><strong class="fee-num">${formatKRW(c.fee)}</strong></div>
              <div class="course-fact"><span>정원 · 대상</span><strong>${c.capacity}명 · ${escHtml(c.target)}</strong></div>
              <div class="course-fact"><span>공공데이터 출처</span><strong>PK ${escHtml(c.sourcePk)} (${escHtml(c.updateCycle)})</strong></div>
            </div>
            <div class="course-rag-reason">
              <strong>매칭 근거:</strong> ${escHtml(buildPrescriptionReason(c, c.isRelaxed))}
            </div>
            <div class="course-card-actions">
              <a href="${escHtml(c.registerUrl)}" target="_blank" rel="noopener noreferrer" class="btn-primary">공식 수강신청 ↗</a>
              <button type="button" class="btn-bookmark ${isSaved ? 'saved' : ''}" data-bookmark-id="${escHtml(c.id)}">
                ${isSaved ? '★ 찜완료' : '☆ 찜하기'}
              </button>
            </div>
            ${
              alt
                ? `<div class="course-alt-note"><strong>마감 시 대안:</strong> ${escHtml(alt.centerName)} · ${escHtml(alt.name.slice(0, 26))} (${formatKRW(alt.fee)})</div>`
                : ''
            }
          </article>`;
      })
      .join('');

    // 4. More Matches Expandable List (up to 15)
    const moreWrap = document.getElementById('matched-more-wrap');
    const moreList = document.getElementById('matched-more-list');
    const moreTitle = document.getElementById('matched-more-title');
    const moreBtn = document.getElementById('btn-toggle-more-courses');

    if (match.more.length > 0) {
      moreWrap.classList.remove('hidden');
      moreTitle.textContent = `추가 매칭 강좌 (${match.more.length}건 · 전체 ${match.exactCount || match.results.length + match.more.length}건 중)`;
      moreBtn.textContent = state.showMoreCourses ? '목록 접기 ▴' : `더보기 펼치기 (${match.more.length}건) ▾`;
      moreList.classList.toggle('hidden', !state.showMoreCourses);

      moreList.innerHTML = match.more
        .map((c) => {
          const isSaved = state.bookmarks.includes(c.id);
          return `
            <div class="more-course-row">
              <div class="more-course-info">
                <strong>${escHtml(c.centerName)} · ${escHtml(c.name)} ${c.isWomenOnly ? '[여성전용]' : ''}</strong>
                <span>${escHtml(c.sport)} · ${escHtml(c.days)} ${escHtml(c.timeRange)} · <strong class="tabular">${formatKRW(c.fee)}</strong> · 정원 ${c.capacity}명 · PK ${escHtml(c.sourcePk)}</span>
              </div>
              <div class="more-course-actions">
                <button type="button" class="btn-bookmark ${isSaved ? 'saved' : ''}" data-bookmark-id="${escHtml(c.id)}">${isSaved ? '★ 찜됨' : '☆ 찜'}</button>
                <a href="${escHtml(c.registerUrl)}" target="_blank" rel="noopener noreferrer" class="btn-outline-cyan btn-sm">수강신청 ↗</a>
              </div>
            </div>`;
        })
        .join('');
    } else {
      moreWrap.classList.add('hidden');
    }

    // Bind bookmark toggles across TOP 3 & More list
    document.querySelectorAll('[data-bookmark-id]').forEach((btn) => {
      btn.addEventListener('click', () => toggleBookmark(btn.getAttribute('data-bookmark-id')));
    });

    renderBookmarksPanel();
    renderWeeklyRoutine(match.results);
  }

  function parseCourseWeekdays(daysStr) {
    const s = String(daysStr || '');
    if (s.includes('매일') || s.includes('월~금') || s.includes('월-금')) return ['월', '수', '금'];
    const found = [];
    for (const d of ['월', '화', '수', '목', '금', '토', '일']) {
      if (s.includes(d)) found.push(d);
    }
    return found.length > 0 ? found : ['월', '수', '금'];
  }

  function renderWeeklyRoutine(topResults) {
    const grid = document.getElementById('weekly-routine-grid');
    const kcalBadge = document.getElementById('routine-kcal-badge');
    if (!grid) return;

    const mainCourse = topResults[0];
    const isLowImpactUser =
      state.coach.age === 'senior' ||
      state.coach.age === 'kids' ||
      state.coach.goal === '근력·재활' ||
      state.seniorMode;

    // Select safe home training videos (NEVER Jumping Trampoline for senior/kids/rehab!)
    const safeHomeVideos = state.data.videos.filter((v) => {
      if (v.isPromoClip) return false;
      if (isLowImpactUser) {
        return v.equipmentNeeded !== 'equipment' && v.intensity !== '고' && !/점핑|트램폴린/.test(v.title);
      }
      return v.equipmentNeeded !== 'equipment';
    });

    const homeVid =
      safeHomeVideos.find((v) => v.planBSlot === 'main') ||
      safeHomeVideos[0] ||
      { title: '매트 필라테스', durationMin: 20, equipmentLabel: '매트 1장' };
    const recoveryVid =
      safeHomeVideos.find((v) => v.planBSlot === 'cooldown' || /테라피|스트레칭|요가/.test(v.title + v.category)) ||
      safeHomeVideos[1] ||
      { title: '헬스테라피 이완 스트레칭', durationMin: 15, equipmentLabel: '매트 1장' };

    const courseDays = mainCourse ? parseCourseWeekdays(mainCourse.days) : ['월', '수', '금'];
    const hasWeekendCourse = courseDays.includes('토') || courseDays.includes('일');
    const targetDays = hasWeekendCourse ? ['월', '수', '금', '토', '일'] : ['월', '화', '수', '목', '금'];

    const courseKcalPerSession = isLowImpactUser ? 210 : /수영|스피닝|축구|테니스|배드민턴|hiit/.test((mainCourse?.sport || '').toLowerCase()) ? 380 : 290;
    const homeKcal = isLowImpactUser ? 140 : 210;
    const recoveryKcal = 95;
    let totalWeeklyKcal = 0;

    const cards = targetDays.map((day, idx) => {
      if (mainCourse && courseDays.includes(day)) {
        totalWeeklyKcal += courseKcalPerSession;
        return {
          day: `${day}요일`,
          type: '거점 강좌',
          cls: 'day-center',
          badge: 'pill-navy',
          title: mainCourse.name,
          meta: `${mainCourse.centerName} · ${mainCourse.timeRange} (약 ${courseKcalPerSession}kcal)`,
        };
      }
      if (idx % 2 === 1) {
        totalWeeklyKcal += homeKcal;
        return {
          day: `${day}요일`,
          type: isLowImpactUser ? '저충격 홈트' : 'Plan B 홈트',
          cls: 'day-home',
          badge: 'pill-cyan',
          title: homeVid.title,
          meta: `PK 15119388 · ${homeVid.durationMin}분 · ${homeVid.equipmentLabel} (${homeKcal}kcal)`,
        };
      }
      totalWeeklyKcal += recoveryKcal;
      return {
        day: `${day}요일`,
        type: '회복·스트레칭',
        cls: 'day-rest',
        badge: 'pill-green',
        title: recoveryVid.title,
        meta: `관절 회복·유연성 · ${recoveryVid.durationMin}분 (${recoveryKcal}kcal)`,
      };
    });

    if (kcalBadge) {
      kcalBadge.textContent = `주간 예상 소모 ${totalWeeklyKcal.toLocaleString('ko-KR')} kcal`;
    }

    grid.innerHTML = cards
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
     Bookmarks (Persisted in localStorage)
     ========================================================================= */
  function toggleBookmark(courseId) {
    const idx = state.bookmarks.indexOf(courseId);
    if (idx >= 0) state.bookmarks.splice(idx, 1);
    else state.bookmarks.unshift(courseId);
    savePersistedState();
    renderBookmarksPanel();
    if (state.activeTab === 'ai-coach') renderAiCoach();
  }

  function renderBookmarksPanel() {
    const count = state.bookmarks.length;
    const hCount = document.getElementById('header-bookmark-count');
    const cCount = document.getElementById('coach-bookmark-count');
    const clearBtn = document.getElementById('btn-clear-bookmarks');
    const listEl = document.getElementById('coach-bookmarks-list');
    if (hCount) hCount.textContent = String(count);
    if (cCount) cCount.textContent = String(count);
    if (clearBtn) clearBtn.classList.toggle('hidden', count === 0);
    if (!listEl) return;

    if (count === 0) {
      listEl.innerHTML = `<p class="bookmarks-empty">관심 강좌의 ☆ 찜하기를 누르면 브라우저에 자동 저장됩니다.</p>`;
      return;
    }

    listEl.innerHTML = state.bookmarks
      .map((id) => state.data.coursesById.get(id))
      .filter(Boolean)
      .map(
        (c) => `
        <div class="bookmark-mini-item">
          <div style="min-width:0;flex:1;">
            <a href="${escHtml(c.registerUrl)}" target="_blank" rel="noopener noreferrer">${escHtml(c.name.slice(0, 24))}${c.name.length > 24 ? '…' : ''} ↗</a>
            <div style="color:#64748B;font-size:0.69rem;">${escHtml(c.centerName)} · ${formatKRW(c.fee)}</div>
          </div>
          <button type="button" class="btn-link-muted" data-remove-bookmark="${escHtml(c.id)}">삭제</button>
        </div>`
      )
      .join('');

    listEl.querySelectorAll('[data-remove-bookmark]').forEach((btn) => {
      btn.addEventListener('click', () => toggleBookmark(btn.getAttribute('data-remove-bookmark')));
    });
  }

  /* =========================================================================
     VIEW 4 Renderer: Plan B 30-Min Home Training + Dynamic Video Sync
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
        const isOverridden = idx === 1 && Boolean(userOverrideVideo);
        const matchedVid =
          (isOverridden ? userOverrideVideo : null) ||
          state.data.videos.find((v) => v.id === st.video_id) ||
          state.data.videos[idx] ||
          state.data.videos[0];
        // Dynamically sync durationMin & coachTip when user swaps STEP 2 video!
        const durMin = isOverridden ? matchedVid.durationMin : Number(st.duration_min || matchedVid?.durationMin || (idx === 1 ? 20 : 5));
        const tip = isOverridden ? matchedVid.coachTip : (st.coach_tip || matchedVid?.coachTip || '');
        return {
          idx,
          label: `STEP ${idx + 1} · ${st.phase} (${durMin}분)`,
          durationSec: durMin * 60,
          title: `[KSPO&CO] ${matchedVid ? matchedVid.title : st.phase}`,
          desc: tip,
          viewsText: matchedVid ? `조회수 ${matchedVid.views.toLocaleString('ko-KR')}회` : '',
          equipmentNeeded: matchedVid ? matchedVid.equipmentNeeded : 'mat',
          equipmentLabel: matchedVid ? matchedVid.equipmentLabel : '매트 1장',
          isPromoClip: matchedVid ? matchedVid.isPromoClip : false,
          video: matchedVid || { url: 'https://www.data.go.kr/data/15119388/fileData.do' },
        };
      });
    }

    const fallbackVid = userOverrideVideo || state.data.videos[0] || { title: '필라테스', durationMin: 20, coachTip: '매트 위 전신 코어 강화', equipmentLabel: '매트 1장', url: 'https://www.data.go.kr/data/15119388/fileData.do' };
    return [
      { idx: 0, label: 'STEP 1 · 워밍업 (5분)', durationSec: 300, title: '관절 가동성 동적 스트레칭', desc: '부상 예방을 위한 전신 관절 워밍업', equipmentLabel: '맨몸·무층간소음', isPromoClip: false, video: fallbackVid },
      { idx: 1, label: `STEP 2 · 메인 강습 (${fallbackVid.durationMin}분)`, durationSec: fallbackVid.durationMin * 60, title: `[KSPO&CO] ${fallbackVid.title}`, desc: fallbackVid.coachTip, equipmentLabel: fallbackVid.equipmentLabel, isPromoClip: Boolean(fallbackVid.isPromoClip), video: fallbackVid },
      { idx: 2, label: 'STEP 3 · 쿨다운 (5분)', durationSec: 300, title: '호흡 이완 & 하체 스트레칭', desc: '심박 안정 및 근육 이완', equipmentLabel: '매트 1장', isPromoClip: false, video: fallbackVid },
    ];
  }

  function renderPlanBView() {
    const banner = document.getElementById('planb-trigger-banner');
    const titleEl = document.getElementById('planb-routine-title');
    const routine = getActiveRoutineTemplate();
    const kcalTxt = routine && routine.kcal_est ? ` · 예상 소모 ${routine.kcal_est} kcal` : '';
    const { ws } = getActiveWeatherSnapshot();

    if (titleEl && routine) {
      titleEl.textContent = state.seniorMode ? `♿ ${routine.name}` : routine.name;
    }

    if (state.seniorMode) {
      banner.className = 'planb-trigger-banner mode-normal';
      banner.innerHTML = `
        <div>
          <strong>♿ 시니어 관절안전 Plan B 루틴 자동 활성화 (${escHtml(routine ? routine.name : '시니어 30분 홈트')}${kcalTxt})</strong>
          <div style="font-size:0.84rem;color:#1E293B;margin-top:2px;">무릎·허리 충격이 적은 맨몸·매트 중심 안전 동작으로 자동 편성되었습니다.</div>
        </div>
        <span class="pill-green">시니어 안전 모드 ON</span>`;
    } else if (state.scenario === 'weather') {
      banner.className = 'planb-trigger-banner mode-alert';
      banner.innerHTML = `
        <div>
          <strong>🚨 우천(${ws.rain_prob}%) · PM2.5 ${ws.pm25_grade}(${ws.pm25}㎍/㎥) 감지 — Plan B 30분 대체 운동 활성화${kcalTxt}</strong>
          <div style="font-size:0.82rem;opacity:0.94;margin-top:2px;">야외 테니스장·축구장 대신 실내 거점 종목 또는 기관 온라인 강습 동영상(PK 15119388 · 실측 56편)으로 운동 습관을 지켜드립니다.</div>
        </div>
        <span class="pill-live" style="background:#fff;color:#9A3412;border:none;">운동 이탈 방어 ON</span>`;
    } else if (state.scenario === 'closure') {
      banner.className = 'planb-trigger-banner mode-closure';
      banner.innerHTML = `
        <div>
          <strong>🚫 올림픽수영장 수질점검 임시휴관 감지 — 수영 대체 30분 지상 코어·실내 종목 전환 완료${kcalTxt}</strong>
          <div style="font-size:0.82rem;opacity:0.94;margin-top:2px;">PK 15059528 휴관 시뮬레이션에 연동해 지상 어깨·코어 보강 루틴과 인근 정상 거점을 즉시 제안합니다.</div>
        </div>
        <span class="pill-live" style="background:#fff;color:#991B1B;border:none;">휴관 자동대응 ON</span>`;
    } else {
      banner.className = 'planb-trigger-banner mode-normal';
      banner.innerHTML = `
        <div>
          <strong>💡 상시 Plan B 30분 대체 홈트 코치 (우천·미세먼지·휴관·피크 혼잡 즉시 대응${kcalTxt})</strong>
          <div style="font-size:0.82rem;color:#334155;margin-top:2px;">상단 <strong>데모 시뮬레이터</strong>에서 '우천·PM2.5 매우나쁨' 또는 '수영장 수질점검 휴관'을 눌러 자동 전환을 체험해 보세요.</div>
        </div>
        <button type="button" class="btn-outline-cyan btn-sm" id="btn-sim-weather-quick">우천 Plan B 체험 →</button>`;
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
    document.getElementById('timer-step-label').textContent = cur.label.split('(')[0].trim();
    document.getElementById('timer-display').textContent = `${mm}:${ss}`;
    document.getElementById('timer-status-text').textContent = state.planB.running ? '진행 중' : '대기 / 일시정지';
    document.getElementById('active-video-title').textContent = cur.title;
    document.getElementById('active-video-desc').textContent = `${cur.desc}${cur.viewsText ? ` (${cur.viewsText})` : ''}`;
    document.getElementById('active-video-link').href = cur.video.url || 'https://www.data.go.kr/data/15119388/fileData.do';

    // Dynamic equipment & promo badges
    const equipBadge = document.getElementById('active-video-equip');
    if (equipBadge) {
      equipBadge.textContent = cur.equipmentLabel || '매트 1장';
      equipBadge.className = cur.equipmentNeeded === 'equipment' ? 'pill-orange' : 'pill-green';
    }
    const promoBadge = document.getElementById('active-video-promo-note');
    if (promoBadge) {
      promoBadge.classList.toggle('hidden', !cur.isPromoClip);
    }

    const circumference = 2 * Math.PI * 60;
    const progress = 1 - state.planB.remainingSec / Math.max(1, cur.durationSec);
    const offset = circumference * (1 - Math.min(1, Math.max(0, progress)));
    const circle = document.getElementById('timer-progress-circle');
    circle.style.strokeDasharray = `${circumference.toFixed(1)}`;
    circle.style.strokeDashoffset = `${offset.toFixed(1)}`;

    document.getElementById('btn-timer-start').textContent = state.planB.running ? '⏸ 일시정지' : '▶ 타이머 시작';

    const doneCount = state.planB.completedSteps.filter(Boolean).length;
    const pct = Math.round((doneCount / 3) * 100);
    document.getElementById('planb-completion-badge').textContent = `오늘 완료율 ${pct}% (${doneCount}/3 단계)`;
    const streakEl = document.getElementById('planb-streak-badge');
    if (streakEl) streakEl.textContent = `🔥 연속 달성 ${state.streakCount}일`;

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
              <span>${escHtml(s.desc)} · [${escHtml(s.equipmentLabel)}]</span>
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
        updateStreakIfCompleted();
        savePersistedState();
        renderPlanBTimerUI();
      });
    });
  }

  function updateStreakIfCompleted() {
    const allDone = state.planB.completedSteps.every(Boolean);
    const todayIso = getKstTodayInfo().iso;
    if (allDone && state.lastCompletedDate !== todayIso) {
      state.streakCount = Math.max(1, state.streakCount + 1);
      state.lastCompletedDate = todayIso;
    }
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
        updateStreakIfCompleted();
        savePersistedState();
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
    const titleEl = document.getElementById('indoor-alt-title');
    if (!listEl) return;

    const selCenter = state.selectedCenterId !== 'all' ? getCenterById(state.selectedCenterId) : null;
    const openIndoor = state.data.centers
      .filter((c) => {
        if (c.isOutdoor) return false;
        if (state.scenario === 'closure' && c._key === 'olympic_pool') return false;
        return true;
      })
      .sort((a, b) => {
        if (!selCenter) return 0;
        const aScore = a.id === selCenter.id ? 2 : a.region === selCenter.region ? 1 : 0;
        const bScore = b.id === selCenter.id ? 2 : b.region === selCenter.region ? 1 : 0;
        return bScore - aScore;
      });

    if (titleEl) {
      titleEl.textContent = selCenter
        ? `${selCenter.shortName}(${selCenter.region}) 기준 실내 대체 거점 추천`
        : '실내 대체 종목 & 인근 거점 즉시 추천';
    }

    listEl.innerHTML = openIndoor
      .slice(0, 4)
      .map((c) => {
        const st = getFacilityLiveStatus(c);
        const isPref = selCenter && (c.id === selCenter.id || c.region === selCenter.region);
        return `
          <div class="indoor-alt-item ${isPref ? 'highlighted' : ''}">
            <strong>${escHtml(c.name)} ${isPref ? '★' : ''}</strong>
            <span>${escHtml(c.region)} · 추천: ${escHtml(c.sports.slice(0, 3).join(', '))}</span>
            <span style="color:#059669;font-weight:700;margin-top:4px;">정상 운영 · 12:00 DCI ${st.scoreDisplay} (${st.label})</span>
          </div>`;
      })
      .join('');
  }

  function renderVideoCatalog() {
    const listEl = document.getElementById('video-catalog-list');
    if (!listEl) return;

    let videos = state.data.videos;
    if (state.videoCategory === '홈트장비불필요') {
      videos = videos.filter((v) => v.equipmentNeeded !== 'equipment' && !v.isPromoClip);
    } else if (state.videoCategory !== 'all') {
      videos = videos.filter(
        (v) =>
          v.conditions.some((c) => c.includes(state.videoCategory)) ||
          v.category.includes(state.videoCategory) ||
          v.title.includes(state.videoCategory)
      );
    }

    const activeVidId = state.planB.selectedVideoId || getPlanBSteps()[1]?.video?.id;

    listEl.innerHTML = videos
      .map((v) => {
        const eqPillCls = v.equipmentNeeded === 'equipment' ? 'pill-orange' : 'pill-green';
        return `
          <div class="video-row-card ${v.id === activeVidId ? 'selected' : ''}" data-video-id="${escHtml(v.id)}">
            <div class="video-row-info">
              <strong>${escHtml(v.title)} ${v.isPromoClip ? '<span class="pill-sim" style="font-size:0.65rem;">홍보클립</span>' : ''}</strong>
              <span>${escHtml(v.category)} · ${v.durationMin}분 · 조회 ${v.views.toLocaleString('ko-KR')}회 · <strong style="color:${v.equipmentNeeded === 'equipment' ? '#B45309' : '#059669'};">${escHtml(v.equipmentLabel)}</strong></span>
            </div>
            <span class="${v.id === activeVidId ? 'pill-cyan' : eqPillCls}">${v.id === activeVidId ? '적용중' : '메인 적용'}</span>
          </div>`;
      })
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
     VIEW 5 Renderer: Data Pipeline, 6-PK Proxy Tester & 2028 Operations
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
      last: '아키텍처 준비',
      next: 'API 키 연동 시 실시간',
      status: '연계 준비',
      module: `조인키: ${e.join_key || '센터·일자'} (API 키 미설정 시 검증 스냅샷 사용)`,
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
    const domainMonthlyKrw = Math.round(Number(ops.domain_monitoring_annual_krw ?? 22000) / 12).toLocaleString('ko-KR');

    document.getElementById('ops-kpi-grid').innerHTML = `
      <div class="ops-kpi-card">
        <div class="ops-kpi-label">실측 연계 데이터 (포털 58종 중)</div>
        <div class="ops-kpi-value tabular">${audit.total_logical_groups || 12}개군 (${audit.total_portal_pks || 15} PK)</div>
        <div class="ops-kpi-sub">공식 CSV ${totalRows}행 실측 · 현행 ${state.data.coursesIndex.length.toLocaleString('ko-KR')}강좌</div>
      </div>
      <div class="ops-kpi-card accent-cyan">
        <div class="ops-kpi-label">일일 배치 캐싱 LLM 예산</div>
        <div class="ops-kpi-value tabular">$${llmUsd} / 월</div>
        <div class="ops-kpi-sub">06:00 KST 1회 배치 설계 (약 ${llmKrw}원/월)</div>
      </div>
      <div class="ops-kpi-card accent-green">
        <div class="ops-kpi-label">서버리스 호스팅 &amp; 목표 SLA</div>
        <div class="ops-kpi-value tabular">$0 / 월 · 99.5%+</div>
        <div class="ops-kpi-sub">설계 목표 SLA ${slaPct}% · 정적 스냅샷 무중단 폴백</div>
      </div>
      <div class="ops-kpi-card accent-orange">
        <div class="ops-kpi-label">서약서 제6조 소스 이관</div>
        <div class="ops-kpi-value">MIT · Docker 완료</div>
        <div class="ops-kpi-sub">기관 CSV PASS ${audit.pass_count ?? 14} · WARN ${audit.warn_count ?? 1} · FAIL ${audit.fail_count ?? 0}</div>
      </div>`;

    let rows = getUnifiedDatasetRows();
    if (state.opsFilter !== 'all') {
      if (state.opsFilter === '외부') rows = rows.filter((r) => r.isExternal);
      else rows = rows.filter((r) => !r.isExternal && r.cycle.includes(state.opsFilter));
    }

    document.getElementById('ops-dataset-tbody').innerHTML = rows
      .map((r) => {
        const stCls = r.isExternal
          ? 'pill-cyan'
          : r.status.includes('WARN')
            ? 'pill-orange'
            : 'pill-green';
        const rowBadge = r.rows ? `<span style="color:#64748B;font-size:0.69rem;margin-left:4px;">(${Number(r.rows).toLocaleString('ko-KR')}행)</span>` : '';
        return `
          <tr>
            <td><span class="pk-code">${escHtml(r.pk)}</span></td>
            <td><strong>${escHtml(r.name)}</strong>${rowBadge}</td>
            <td style="white-space:nowrap;">${escHtml(r.cycle)}</td>
            <td class="tabular" style="font-size:0.72rem;color:#475569;white-space:nowrap;">${escHtml(r.last)} → ${escHtml(r.next)}</td>
            <td><span class="${stCls}">${escHtml(r.status)}</span></td>
            <td style="font-size:0.73rem;color:#334155;">${escHtml(r.module)}</td>
          </tr>`;
      })
      .join('');

    const diffs = audit.detected_diffs || [];
    const heteroNote = {
      title: '이기종 4대 센터 CSV 컬럼 자동 어댑터 (수강금액/강좌금액/금액 3종 통일)',
      tag: '스키마보정',
      detail: '시간구분자(-/~)·★특수문자·만료/폐강/0분 강좌 자동 정제 → 오류 0건',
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
        <div class="cost-row-head"><span>2. 1일 1회(06:00) 배치 캐싱 LLM 공지 요약 예산</span><strong class="tabular">약 ${llmKrw}원 / 월 ($${llmUsd})</strong></div>
        <div class="cost-bar-bg"><div class="cost-bar-fill" style="width:16%;background:#0095D9;"></div></div>
      </div>
      <div class="cost-row">
        <div class="cost-row-head"><span>3. 도메인·GitHub Actions 수집·헬스체크 (연 22,000원)</span><strong class="tabular">약 ${domainMonthlyKrw}원 / 월</strong></div>
        <div class="cost-bar-bg"><div class="cost-bar-fill" style="width:24%;background:#003366;"></div></div>
      </div>
      <div class="cost-total-banner">
        ✅ 산정 월 운영비 약 ${totalMonthlyKrw}원 (보수적 상한 월 1.2만원 / 연 15만원 이내) · 2028년 무중단 &amp; MIT/Docker 이관 보증
      </div>`;
  }

  /* =========================================================================
     Global Controls & Cross-Tab Synchronization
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

  function setGlobalCenter(centerId, persist = true) {
    state.selectedCenterId = centerId || 'all';
    if (state.selectedCenterId !== 'all') {
      state.mapSelectedCenterId = state.selectedCenterId;
    }

    const globalSel = document.getElementById('global-center-select');
    if (globalSel && globalSel.value !== state.selectedCenterId) {
      globalSel.value = state.selectedCenterId;
    }

    // Propagate consistently to Tab 3 (#coach-center)
    state.coach.center = state.selectedCenterId;
    if (state.selectedCenterId !== 'all') state.coach.regionFilter = null;
    syncCoachFormInputs();

    if (persist) savePersistedState();

    // Propagate live to ALL active/supporting views
    renderDashboard();
    renderHeatmapView();
    renderAiCoach();
    renderPlanBView();
  }

  function setScenario(scenario, persist = true) {
    state.scenario = scenario;
    document.querySelectorAll('.sim-btn').forEach((btn) => {
      const active = btn.getAttribute('data-scenario') === scenario;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    state.planB.selectedVideoId = null;
    if (scenario === 'closure') {
      const pool = state.data.centers.find((c) => c._key === 'olympic_pool');
      if (pool) state.mapSelectedCenterId = pool.id;
    }

    if (persist) savePersistedState();

    renderDashboard();
    renderHeatmapView();
    renderAiCoach();
    renderPlanBView();

    if (state.seniorMode) {
      document.getElementById('senior-voice-caption').textContent = getScenarioNarrative().voiceText;
    }
  }

  function toggleSeniorMode(forceState, persist = true) {
    state.seniorMode = typeof forceState === 'boolean' ? forceState : !state.seniorMode;
    document.documentElement.classList.toggle('senior-mode', state.seniorMode);
    document.body.classList.toggle('senior-mode', state.seniorMode);
    document.getElementById('btn-senior-mode').setAttribute('aria-pressed', String(state.seniorMode));
    document.getElementById('senior-assist-bar').classList.toggle('hidden', !state.seniorMode);

    if (state.seniorMode) {
      document.getElementById('senior-voice-caption').textContent = getScenarioNarrative().voiceText;
    }

    // Immediately switch Tab 4 routine to PLANB-SENIOR (or back) without needing tab re-entry!
    state.planB.selectedVideoId = null;
    if (!state.planB.running) {
      const steps = getPlanBSteps();
      state.planB.remainingSec = (steps[state.planB.currentStepIdx] || steps[0]).durationSec;
    }
    renderPlanBView();
    if (state.activeTab === 'ai-coach') renderAiCoach();

    if (persist) savePersistedState();
  }

  function triggerVoiceReadout() {
    const text = getScenarioNarrative().voiceText;
    document.getElementById('senior-voice-caption').textContent = `🔊 [음성 안내 재생 중] ${text}`;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = 'ko-KR';
        utter.rate = 0.92;
        window.speechSynthesis.speak(utter);
      } catch {
        // Visual caption remains active
      }
    }
  }

  function stopVoiceReadout() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    const cap = document.getElementById('senior-voice-caption');
    if (cap) cap.textContent = '■ 음성 안내를 정지했습니다. 다시 들으시려면 "오늘 브리핑 듣기"를 눌러주세요.';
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
    document.getElementById('btn-voice-stop').addEventListener('click', stopVoiceReadout);

    document.getElementById('global-center-select').addEventListener('change', (e) => {
      setGlobalCenter(e.target.value, true);
    });

    document.getElementById('btn-header-bookmarks').addEventListener('click', () => {
      switchTab('ai-coach');
      const panel = document.getElementById('coach-bookmarks-panel');
      if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });

    document.getElementById('btn-clear-bookmarks').addEventListener('click', () => {
      state.bookmarks = [];
      savePersistedState();
      renderBookmarksPanel();
      if (state.activeTab === 'ai-coach') renderAiCoach();
    });

    // Notice filter & expand-all toggle
    document.querySelectorAll('[data-notice-cat]').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.noticeCategory = chip.getAttribute('data-notice-cat');
        document.querySelectorAll('[data-notice-cat]').forEach((c) => c.classList.toggle('active', c === chip));
        renderNotices();
      });
    });

    document.getElementById('btn-toggle-all-notices').addEventListener('click', () => {
      state.showAllNotices = !state.showAllNotices;
      renderNotices();
    });

    // AI Coach manual form controls
    const rerunCoachFromControls = () => {
      state.coach.age = document.getElementById('coach-age').value;
      state.coach.grade = document.getElementById('coach-grade').value;
      state.coach.goal = document.getElementById('coach-goal').value;
      state.coach.time = document.getElementById('coach-time').value;
      state.coach.center = document.getElementById('coach-center').value;
      if (state.coach.center !== 'all') state.coach.regionFilter = null;
      state.coach.budget = Number(document.getElementById('coach-budget').value);
      state.coach.budgetExplicit = state.coach.budget < 300000;
      state.coach.outOfDomain = false;
      state.coach.queryMode = 'filter';
      syncCoachFormInputs();
      renderAiCoach();
    };

    ['coach-age', 'coach-grade', 'coach-goal', 'coach-time', 'coach-center'].forEach((id) => {
      document.getElementById(id).addEventListener('change', rerunCoachFromControls);
    });
    document.getElementById('coach-budget').addEventListener('input', rerunCoachFromControls);

    document.getElementById('btn-run-ai-match').addEventListener('click', () => {
      const val = document.getElementById('ai-nl-query').value;
      if (parseKoreanQuery(val)) {
        state.showMoreCourses = false;
        renderAiCoach();
      }
    });

    document.getElementById('ai-nl-query').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (parseKoreanQuery(e.target.value)) {
          state.showMoreCourses = false;
          renderAiCoach();
        }
      }
    });

    const PRESET_MAP = {
      worker: '3등급 직장인, 퇴근 후 9만원 이하 송파 수영·헬스',
      senior: '시니어 관절 무리 없는 아쿠아로빅·요가',
      kids: '어린이 방과후 수영·축구 입문',
    };
    document.querySelectorAll('.preset-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const text = PRESET_MAP[chip.getAttribute('data-preset')] || chip.textContent;
        document.getElementById('ai-nl-query').value = text;
        if (parseKoreanQuery(text)) {
          state.showMoreCourses = false;
          renderAiCoach();
        }
      });
    });

    document.getElementById('btn-reset-coach').addEventListener('click', () => {
      state.coach = {
        query: '',
        age: '2030',
        grade: '3등급',
        goal: 'all',
        time: 'all',
        center: 'all',
        regionFilter: null,
        budget: 120000,
        budgetExplicit: false,
        excludedSports: [],
        requiredSports: [],
        wantWeekend: false,
        wantWomenOnly: false,
        wantBeginner: false,
        wantFreeSwim: false,
        queryMode: 'filter',
        outOfDomain: false,
        feedbackMsg: '',
        feedbackWarn: false,
      };
      state.showMoreCourses = false;
      document.getElementById('ai-nl-query').value = '';
      syncCoachFormInputs();
      renderCoachFeedback();
      renderAiCoach();
    });

    document.getElementById('btn-toggle-more-courses').addEventListener('click', () => {
      state.showMoreCourses = !state.showMoreCourses;
      renderAiCoach();
    });

    // Plan B Timer & Video Filters
    document.getElementById('btn-timer-start').addEventListener('click', toggleTimer);
    document.getElementById('btn-timer-next').addEventListener('click', () => selectPlanBStep((state.planB.currentStepIdx + 1) % 3));
    document.getElementById('btn-timer-reset').addEventListener('click', () => {
      state.planB.completedSteps = [false, false, false];
      savePersistedState();
      selectPlanBStep(0);
    });

    document.querySelectorAll('[data-video-cat]').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.videoCategory = chip.getAttribute('data-video-cat');
        document.querySelectorAll('[data-video-cat]').forEach((c) => c.classList.toggle('active', c === chip));
        renderVideoCatalog();
      });
    });

    // Ops Monitor Filters & 6-PK Live Proxy Tester
    document.querySelectorAll('[data-ops-type]').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.opsFilter = chip.getAttribute('data-ops-type');
        document.querySelectorAll('[data-ops-type]').forEach((c) => c.classList.toggle('active', c === chip));
        renderOpsMonitor();
      });
    });

    document.getElementById('btn-test-proxy').addEventListener('click', async () => {
      const pk = document.getElementById('proxy-pk-select').value || '15056513';
      const out = document.getElementById('proxy-test-result');
      out.classList.remove('hidden');
      out.textContent = `GET /api/live-proxy?pk=${pk} 호출 중...`;
      try {
        const res = await fetch(`/api/live-proxy?pk=${encodeURIComponent(pk)}`);
        const json = await res.json();
        const upInfo = json.upstream_status ? ` | upstream=${json.upstream_status}` : '';
        const fbNote = json.upstream_message ? ` | msg=${json.upstream_message}` : '';
        out.textContent = `[HTTP ${res.status}] mode=${json.mode}${upInfo} | pk=${json.pk} (${json.dataset_name}) | data_type=${json.data_type || 'notices'} | count=${json.count ?? 'ok'} | cache_hit=${json.cache_hit} | endpoint=${json.endpoint || 'kcisa'}${fbNote}`;
      } catch (err) {
        out.textContent = `[Offline Fallback] 정적 환경에서는 검증 배치 스냅샷이 자동 서빙됩니다. (${err.message})`;
      }
    });
  }

  /* =========================================================================
     Bootstrap
     ========================================================================= */
  async function init() {
    loadPersistedState();
    bindEvents();
    const loadingBanner = document.getElementById('loading-banner');

    try {
      const [centersRaw, coursesRaw, coursesIndexRaw, videosRaw, noticesRaw, utilizationRaw, auditRaw] = await Promise.all([
        fetchJson('/data/centers.json'),
        fetchJson('/data/courses.json'),
        fetchJson('/data/courses_index.json'),
        fetchJson('/data/videos.json'),
        fetchJson('/data/notices.json'),
        fetchJson('/data/utilization.json'),
        fetchJson('/data/schema_audit.json'),
      ]);

      state.data.centers = normalizeCenters(centersRaw);
      const { normalized, byId, curatedArr } = normalizeCoursesIndex(coursesIndexRaw, coursesRaw);
      state.data.coursesIndex = normalized;
      state.data.coursesById = byId;
      state.data.coursesCurated = curatedArr;
      state.data.coursesMeta = coursesRaw || {};
      state.data.videos = normalizeVideos(videosRaw);
      state.data.videosMeta = videosRaw || {};
      state.data.routines30 = (videosRaw && videosRaw.routines_30min) || [];
      state.data.notices = normalizeNotices(noticesRaw);
      state.data.utilization = utilizationRaw;
      state.data.schemaAudit = auditRaw;

      if (utilizationRaw && utilizationRaw.thresholds) {
        state.data.dciThresholds = utilizationRaw.thresholds;
      }

      // Validate restored center ID
      if (state.selectedCenterId !== 'all' && !state.data.centers.some((c) => c.id === state.selectedCenterId)) {
        state.selectedCenterId = 'all';
      }
      state.mapSelectedCenterId =
        state.selectedCenterId !== 'all'
          ? state.selectedCenterId
          : state.data.centers[0]?.id || null;

      populateCenterSelectors();

      // Apply restored state cleanly without double-saving
      document.getElementById('global-center-select').value = state.selectedCenterId;
      state.coach.center = state.selectedCenterId;
      syncCoachFormInputs();

      document.querySelectorAll('.sim-btn').forEach((btn) => {
        const active = btn.getAttribute('data-scenario') === state.scenario;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
      });

      if (state.seniorMode) {
        toggleSeniorMode(true, false);
      }

      const initSteps = getPlanBSteps();
      state.planB.remainingSec = initSteps[0].durationSec;

      loadingBanner.classList.add('hidden');
      renderBookmarksPanel();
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
