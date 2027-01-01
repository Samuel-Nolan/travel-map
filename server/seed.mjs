import crypto from 'node:crypto';
import { hashPasscode } from './auth.mjs';
import { estimateRouteSegment } from './geo.mjs';

export const DAY_PALETTE = [
  '#2563EB', // 湖蓝
  '#D97706', // 琥珀
  '#DB2777', // 莓红
  '#059669', // 竹青
  '#7C3AED', // 紫藤
  '#DC2626', // 朱砂
];

export const CITY_CENTERS = {
  杭州: { lng: 120.1489, lat: 30.246 },
  成都: { lng: 104.0665, lat: 30.5723 },
  北京: { lng: 116.3971, lat: 39.9165 },
  上海: { lng: 121.4903, lat: 31.2397 },
  西安: { lng: 108.948, lat: 34.2632 },
  重庆: { lng: 106.577, lat: 29.563 },
  大理: { lng: 100.2256, lat: 25.6897 },
  南京: { lng: 118.7969, lat: 32.0603 },
  厦门: { lng: 118.0894, lat: 24.4798 },
  苏州: { lng: 120.6196, lat: 31.2994 },
};

// 城市短链：/trip/chongqing 这样的可读 URL，与 CITY_CENTERS 同键
export const CITY_SLUGS = {
  杭州: 'hangzhou',
  成都: 'chengdu',
  北京: 'beijing',
  上海: 'shanghai',
  西安: 'xian',
  重庆: 'chongqing',
  大理: 'dali',
  南京: 'nanjing',
  厦门: 'xiamen',
  苏州: 'suzhou',
};

export const BUILT_IN_POIS = [
  // 杭州
  {
    poi_id: 'hz-duanqiao',
    city: '杭州',
    name: '断桥残雪',
    address: '西湖区北山街东端',
    lng: 120.151185,
    lat: 30.258183,
    category: 'scenic',
    stay_minutes: 40,
    closed_info: '全天开放',
    reservation_note: '免费免预约',
    notes: '建议早上 8 点前到，游人少且湖面有薄雾，沿白堤往孤山走很舒服。',
  },
  {
    poi_id: 'hz-quyuan',
    city: '杭州',
    name: '曲院风荷',
    address: '西湖区北山街89号',
    lng: 120.132541,
    lat: 30.251225,
    category: 'photo',
    stay_minutes: 50,
    closed_info: '全天开放',
    reservation_note: '免费免预约',
    notes: '湖边木栈道与红枫倒影绝佳，带长焦拍九曲桥人像非常出片。',
  },
  {
    poi_id: 'hz-lingyin',
    city: '杭州',
    name: '灵隐寺（飞来峰）',
    address: '西湖区灵隐路法云弄1号',
    lng: 120.101425,
    lat: 30.240833,
    category: 'scenic',
    stay_minutes: 120,
    closed_info: '07:00-18:00（17:30 停止入园）',
    reservation_note: '需买飞来峰景区门票 + 灵隐寺香花券，节假日提前在小程序购票',
    notes: '先逛飞来峰石刻，再进灵隐寺。寺门口十八籽手串排队较多，出口旁有素面馆。',
  },
  {
    poi_id: 'hz-faxi',
    city: '杭州',
    name: '法喜寺（上天竺）',
    address: '西湖区天竺路338号',
    lng: 120.097246,
    lat: 30.217903,
    category: 'photo',
    stay_minutes: 60,
    closed_info: '06:30-18:00',
    reservation_note: '门票 10 元现场扫码/小程序均可',
    notes: '最高处大雄宝殿旁转角机位可俯瞰黄色屋檐全景；下山可坐景区观光车到灵隐。',
  },
  {
    poi_id: 'hz-longjing',
    city: '杭州',
    name: '龙井村（十里琅珰入口）',
    address: '西湖区龙井路龙井村',
    lng: 120.111275,
    lat: 30.223342,
    category: 'cafe',
    stay_minutes: 90,
    closed_info: '茶农院落约 09:00-19:00',
    reservation_note: '茶园拍照免费，找农家喝茶建议先问清价位',
    notes: '穿过茶山石阶往九溪或十里琅珰走 20 分钟就能俯瞰整片梯田茶园，穿防滑鞋。',
  },
  {
    poi_id: 'hz-manjuelong',
    city: '杭州',
    name: '满觉陇 · 汤屋打卡点',
    address: '西湖区下满觉陇路75号附近',
    lng: 120.129211,
    lat: 30.218952,
    category: 'photo',
    stay_minutes: 50,
    closed_info: '全天开放，秋季桂花季人多',
    reservation_note: '无需预约，周末建议早上去',
    notes: '山坡网红「汤屋」只能在外侧台阶拍照勿打扰居民；沿路有几家桂花拿铁不错。',
  },
  {
    poi_id: 'hz-shiwukui',
    city: '杭州',
    name: '十五奎巷 & 河坊街美食',
    address: '上城区十五奎巷',
    lng: 120.168421,
    lat: 30.237145,
    category: 'food',
    stay_minutes: 80,
    closed_info: '小店多为 10:30-21:00，部分老字号下午休息',
    reservation_note: '热门杭帮菜（如福缘居、方老大）建议 16:40 前取号',
    notes: '葱包烩、游埠豆浆、脆皮大肠集中在这片，比主街河坊街更地道且人少。',
  },
  {
    poi_id: 'hz-citybalcony',
    city: '杭州',
    name: '钱江新城城市阳台',
    address: '上城区解放东路钱塘江畔',
    lng: 120.214178,
    lat: 30.244201,
    category: 'scenic',
    stay_minutes: 45,
    closed_info: '灯光秀通常周二/周五/周六 19:30 & 20:30（季节会调整）',
    reservation_note: '免费免预约',
    notes: '江边风大带外套；如果当日没灯光秀，看看对岸奥体莲花碗夜景也很赞。',
  },
  {
    poi_id: 'hz-xixi',
    city: '杭州',
    name: '西溪国家湿地公园（周家村）',
    address: '西湖区天目山路518号',
    lng: 120.062815,
    lat: 30.264785,
    category: 'scenic',
    stay_minutes: 150,
    closed_info: '07:30-18:30',
    reservation_note: '摇橹船需现场排队（100元/小时按船算，最多坐6人）',
    notes: '备选好去处：坐电瓶船太走马观花，人多拼一条摇橹船性价比很高。',
  },
  {
    poi_id: 'hz-zhemei',
    city: '杭州',
    name: '浙江美术馆',
    address: '西湖区南山路138号',
    lng: 120.153642,
    lat: 30.233901,
    category: 'scenic',
    stay_minutes: 75,
    closed_info: '周一闭馆（重要！节假日除外）',
    reservation_note: '微信搜「浙江美术馆」公众号免费预约',
    notes: '建筑本身白墙黑瓦很好看，雨天备选绝佳去处，记得避开周一！',
  },
  {
    poi_id: 'hz-tianmuli',
    city: '杭州',
    name: '天目里 OōEli',
    address: '西湖区天目山路398号',
    lng: 120.095694,
    lat: 30.269258,
    category: 'cafe',
    stay_minutes: 90,
    closed_info: '10:00-22:00',
    reservation_note: '茑屋书店免预约，美术馆按展览购票',
    notes: '清水混凝土园区 + 茑屋书店 + %Arabica + 买手店，适合下午逛喝咖啡。',
  },
  {
    poi_id: 'hz-fuyuanju',
    city: '杭州',
    name: '福缘居酒楼',
    address: '上城区河坊街35号',
    lng: 120.174351,
    lat: 30.240118,
    category: 'food',
    stay_minutes: 75,
    closed_info: '11:00-14:00，16:30-21:00',
    reservation_note: '不可线上预约，务必提前现场取号',
    notes: '必点：脆皮大肠、油淋鸡、醉虾、杭三鲜，人均约 95 元。',
  },
  // 成都
  {
    poi_id: 'cd-panda',
    city: '成都',
    name: '成都大熊猫繁育研究基地',
    address: '成华区熊猫大道1375号',
    lng: 104.14536,
    lat: 30.73795,
    category: 'scenic',
    stay_minutes: 180,
    closed_info: '07:30-18:00（花花所在6号别墅排队久）',
    reservation_note: '务必提前 3-7 天在官方公众号抢上午场门票！',
    notes: '7:30 开园就从南门进直奔太阳产房/6号别墅，上午熊猫最活跃；下午大多在睡觉。',
  },
  {
    poi_id: 'cd-dongjiao',
    city: '成都',
    name: '东郊记忆',
    address: '成华区建设南支路4号',
    lng: 104.12257,
    lat: 30.66865,
    category: 'photo',
    stay_minutes: 100,
    closed_info: '园区全天开放，店铺 10:30-22:00',
    reservation_note: '免门票，部分沉浸展单独购票',
    notes: '红色砖墙「成都」大字墙在东山音乐广场附近，红墙拍照好看，国潮买手店多。',
  },
  {
    poi_id: 'cd-wangping',
    city: '成都',
    name: '望平街 · 猛追湾河边夜市',
    address: '成华区望平街',
    lng: 104.09198,
    lat: 30.66126,
    category: 'food',
    stay_minutes: 90,
    closed_info: '咖啡馆白天开，小吃/餐馆 17:00 后最热闹',
    reservation_note: '无需预约',
    notes: '几何书店、小众咖啡与夜宵一应俱全，晚饭后沿着锦江散步看电视塔倒影。',
  },
  {
    poi_id: 'cd-heming',
    city: '成都',
    name: '人民公园 · 鹤鸣茶社',
    address: '青羊区少城路12号人民公园内',
    lng: 104.05665,
    lat: 30.65842,
    category: 'cafe',
    stay_minutes: 90,
    closed_info: '07:00-22:00',
    reservation_note: '湖边好位置靠抢，建议上午 10 点前到',
    notes: '点一杯碧潭飘雪 + 钟水饺，顺便体验成都掏耳朵，不要太晒时去湖边坐。',
  },
  {
    poi_id: 'cd-caotang',
    city: '成都',
    name: '杜甫草堂博物馆',
    address: '青羊区青华路37号',
    lng: 104.02854,
    lat: 30.66018,
    category: 'scenic',
    stay_minutes: 110,
    closed_info: '09:00-18:00（一般周一不闭馆，节后偶有维护）',
    reservation_note: '门票 50 元，官方公众号购票刷身份证进',
    notes: '红墙竹影拍照必走南门到花径一段，讲解很有必要（可租电子导览）。',
  },
  {
    poi_id: 'cd-yulin',
    city: '成都',
    name: '玉林西路 · 小酒馆片区',
    address: '武侯区玉林西路55号',
    lng: 104.06098,
    lat: 30.63175,
    category: 'food',
    stay_minutes: 90,
    closed_info: '街区全天，酒吧 19:00 后营业',
    reservation_note: '玉林串串/冒菜饭点排长队',
    notes: '推荐走玉林东路—芳华街—玉林西路一条线，老居民楼里的咖啡和糖水很松弛。',
  },
  // 上海 / 北京 / 西安 / 重庆 / 大理 种子POI（供搜索演示）
  {
    poi_id: 'sh-waitan',
    city: '上海',
    name: '外滩观景平台',
    address: '黄浦区中山东一路',
    lng: 121.490317,
    lat: 31.241701,
    category: 'scenic',
    stay_minutes: 60,
    closed_info: '亮灯时间约 18:00-22:00（夏季 19:00-23:00）',
    reservation_note: '免费免预约',
    notes: '避开南京东路正出口人潮，从北京东路或金陵东路拐进外滩风景更好。',
  },
  {
    poi_id: 'sh-anfu',
    city: '上海',
    name: '安福路 & 武康大楼',
    address: '徐汇区安福路 / 淮海中路1850号',
    lng: 121.43753,
    lat: 31.20641,
    category: 'photo',
    stay_minutes: 90,
    closed_info: '街区全天，店铺多为 10:00-21:00',
    reservation_note: '免预约',
    notes: '武康大楼对角十字路口斑马线最经典，周末人极多，建议上午顺光来。',
  },
  {
    poi_id: 'bj-gugong',
    city: '北京',
    name: '故宫博物院（午门进）',
    address: '东城区景山前街4号',
    lng: 116.397026,
    lat: 39.918058,
    category: 'scenic',
    stay_minutes: 210,
    closed_info: '周一闭馆（法定节假日除外）',
    reservation_note: '提前 7 天 20:00 在「故宫博物院」小程序抢票，现场无售票！',
    notes: '只能从午门（南门）进，神武门（北门）出后正好过马路登景山万春亭看日落。',
  },
  {
    poi_id: 'bj-jingshan',
    city: '北京',
    name: '景山公园 · 万春亭',
    address: '西城区景山西街44号',
    lng: 116.396734,
    lat: 39.926165,
    category: 'photo',
    stay_minutes: 50,
    closed_info: '06:30-21:00',
    reservation_note: '门票 2 元，可现场扫码',
    notes: '故宫神武门出来正对面，15 分钟爬到顶可俯瞰紫禁城中轴线金色屋顶。',
  },
  {
    poi_id: 'cq-hongya',
    city: '重庆',
    name: '洪崖洞民俗风貌区',
    address: '渝中区嘉陵江滨江路88号',
    lng: 106.57867,
    lat: 29.56213,
    category: 'scenic',
    stay_minutes: 60,
    closed_info: '亮灯约 18:30-23:00',
    reservation_note: '免费但需小程序线上领入园码',
    notes: '别在 11 楼跟着电梯挤！走千厮门大桥人行道或江北嘴大剧院江滩拍全景更好看。',
  },
  {
    poi_id: 'xa-dayanta',
    city: '西安',
    name: '大雁塔 · 大唐不夜城',
    address: '雁塔区慈恩路1号',
    lng: 108.96411,
    lat: 34.21895,
    category: 'scenic',
    stay_minutes: 120,
    closed_info: '大唐不夜城夜间演出多在 19:00-22:00',
    reservation_note: '大慈恩寺购票入内，不夜城步行街免费',
    notes: '大悦城 4 楼观景台可以免费拍到大雁塔同框机位。',
  },
  {
    poi_id: 'dl-erhai',
    city: '大理',
    name: '洱海生态廊道 · 磻溪村 S 弯',
    address: '大理市银桥镇磻溪村',
    lng: 100.16742,
    lat: 25.77456,
    category: 'photo',
    stay_minutes: 90,
    closed_info: '生态廊道全天（禁止外部机动车进入）',
    reservation_note: '免门票，可租共享单车或电瓶车骑行',
    notes: '早上 7:30-8:30 日出前后人最少、海面金光最美，中午紫外线强注意防晒。',
  },
];

export function seedIfEmpty(db) {
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM trips').get();
  if (countRow && countRow.count > 0) return;

  const now = new Date().toISOString();

  const insertTrip = db.prepare(`
    INSERT INTO trips (id, slug, title, city, description, passcode_hash, forked_from, center_lng, center_lat, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)
  `);
  const insertDay = db.prepare(`
    INSERT INTO trip_days (id, trip_id, day_index, title, date_label, summary, color)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertStop = db.prepare(`
    INSERT INTO trip_stops (id, trip_id, day_id, sort_order, poi_id, name, address, lng, lat, category, stay_minutes, closed_info, reservation_note, notes, cost_estimate, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertSeg = db.prepare(`
    INSERT INTO route_segments (id, trip_id, day_id, from_stop_id, to_stop_id, travel_mode, distance_m, duration_sec, polyline_json, source, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // Trip 1: 杭州 2 日漫游
  const hzTripId = crypto.randomUUID();
  insertTrip.run(
    hzTripId,
    'hangzhou-weekend',
    '杭州 2 日慢游 · 西湖茶山与烟火',
    '杭州',
    '周末和朋友去杭州逛西湖、上茶山、吃十五奎巷。路线按顺路顺序排好，备选池里还留了雨天美术馆和西溪备选。',
    hashPasscode('6688'),
    120.141,
    30.242,
    now,
    now
  );

  const hzDay1Id = crypto.randomUUID();
  const hzDay2Id = crypto.randomUUID();
  insertDay.run(
    hzDay1Id,
    hzTripId,
    1,
    '西湖西北岸 → 灵隐古刹',
    'Day 1 · 周六',
    '清晨避开断桥人潮，沿着北山街一路向西进山拜寺，下午祈福拍照节奏轻松。',
    DAY_PALETTE[0]
  );
  insertDay.run(
    hzDay2Id,
    hzTripId,
    2,
    '茶山竹海 → 城南美食夜市',
    'Day 2 · 周日',
    '上午龙井茶山吸氧漫步，下午满觉陇喝咖啡，傍晚下山吃十五奎巷本帮菜。',
    DAY_PALETTE[1]
  );

  const hzStopsData = [
    // Day 1
    {
      dayId: hzDay1Id,
      order: 0,
      poi: BUILT_IN_POIS[0],
      cost: 0,
      modeToNext: 'walking',
    },
    {
      dayId: hzDay1Id,
      order: 1,
      poi: BUILT_IN_POIS[1],
      cost: 0,
      modeToNext: 'transit',
    },
    {
      dayId: hzDay1Id,
      order: 2,
      poi: BUILT_IN_POIS[2],
      cost: 75,
      modeToNext: 'walking',
    },
    {
      dayId: hzDay1Id,
      order: 3,
      poi: BUILT_IN_POIS[3],
      cost: 10,
      modeToNext: null,
    },
    // Day 2
    {
      dayId: hzDay2Id,
      order: 0,
      poi: BUILT_IN_POIS[4],
      cost: 40,
      modeToNext: 'walking',
    },
    {
      dayId: hzDay2Id,
      order: 1,
      poi: BUILT_IN_POIS[5],
      cost: 38,
      modeToNext: 'driving',
    },
    {
      dayId: hzDay2Id,
      order: 2,
      poi: BUILT_IN_POIS[6],
      cost: 95,
      modeToNext: 'transit',
    },
    {
      dayId: hzDay2Id,
      order: 3,
      poi: BUILT_IN_POIS[7],
      cost: 0,
      modeToNext: null,
    },
    // Wishlist (备选池: dayId = null)
    {
      dayId: null,
      order: 0,
      poi: BUILT_IN_POIS[8],
      cost: 80,
      modeToNext: null,
    },
    {
      dayId: null,
      order: 1,
      poi: BUILT_IN_POIS[9],
      cost: 0,
      modeToNext: null,
    },
    {
      dayId: null,
      order: 2,
      poi: BUILT_IN_POIS[10],
      cost: 50,
      modeToNext: null,
    },
    {
      dayId: null,
      order: 3,
      poi: BUILT_IN_POIS[11],
      cost: 95,
      modeToNext: null,
    },
  ];

  const createdStopsByDay = { [hzDay1Id]: [], [hzDay2Id]: [] };
  for (const item of hzStopsData) {
    const stopId = crypto.randomUUID();
    const record = {
      id: stopId,
      day_id: item.dayId,
      lng: item.poi.lng,
      lat: item.poi.lat,
      modeToNext: item.modeToNext,
    };
    insertStop.run(
      stopId,
      hzTripId,
      item.dayId,
      item.order,
      item.poi.poi_id,
      item.poi.name,
      item.poi.address,
      item.poi.lng,
      item.poi.lat,
      item.poi.category,
      item.poi.stay_minutes,
      item.poi.closed_info,
      item.poi.reservation_note,
      item.poi.notes,
      item.cost,
      now
    );
    if (item.dayId) {
      createdStopsByDay[item.dayId].push(record);
    }
  }

  for (const [dayId, list] of Object.entries(createdStopsByDay)) {
    for (let i = 0; i < list.length - 1; i += 1) {
      const from = list[i];
      const to = list[i + 1];
      const seg = estimateRouteSegment(from, to, from.modeToNext || 'walking');
      insertSeg.run(
        crypto.randomUUID(),
        hzTripId,
        dayId,
        from.id,
        to.id,
        seg.travel_mode,
        seg.distance_m,
        seg.duration_sec,
        seg.polyline_json,
        seg.source,
        now
      );
    }
  }

  // Trip 2: 成都周末散步
  const cdTripId = crypto.randomUUID();
  insertTrip.run(
    cdTripId,
    'chengdu-chill',
    '成都周末松弛路线 · 熊猫茶社与夜酒',
    '成都',
    '早起看一次熊猫花花，剩下时间全部留给晒太阳喝盖碗茶和晚上走街串巷吃串串。',
    hashPasscode('8888'),
    104.076,
    30.676,
    now,
    now
  );

  const cdDay1Id = crypto.randomUUID();
  const cdDay2Id = crypto.randomUUID();
  insertDay.run(
    cdDay1Id,
    cdTripId,
    1,
    '熊猫基地 → 东郊记忆与望平街',
    'Day 1 · 城北东门',
    '上午早起冲熊猫，中午回市区吃面休息，傍晚去东郊和望平街拍照。',
    DAY_PALETTE[3]
  );
  insertDay.run(
    cdDay2Id,
    cdTripId,
    2,
    '人民公园喝茶 → 草堂与玉林夜walk',
    'Day 2 · 老城慢摇',
    '地道老成都松弛动线：喝茶掏耳朵 → 竹影红墙 → 玉林夜宵收尾。',
    DAY_PALETTE[2]
  );

  const cdStopsData = [
    { dayId: cdDay1Id, order: 0, poi: BUILT_IN_POIS[12], cost: 55, modeToNext: 'driving' },
    { dayId: cdDay1Id, order: 1, poi: BUILT_IN_POIS[13], cost: 30, modeToNext: 'transit' },
    { dayId: cdDay1Id, order: 2, poi: BUILT_IN_POIS[14], cost: 85, modeToNext: null },
    { dayId: cdDay2Id, order: 0, poi: BUILT_IN_POIS[15], cost: 45, modeToNext: 'transit' },
    { dayId: cdDay2Id, order: 1, poi: BUILT_IN_POIS[16], cost: 50, modeToNext: 'driving' },
    { dayId: cdDay2Id, order: 2, poi: BUILT_IN_POIS[17], cost: 90, modeToNext: null },
  ];

  const cdByDay = { [cdDay1Id]: [], [cdDay2Id]: [] };
  for (const item of cdStopsData) {
    const stopId = crypto.randomUUID();
    insertStop.run(
      stopId,
      cdTripId,
      item.dayId,
      item.order,
      item.poi.poi_id,
      item.poi.name,
      item.poi.address,
      item.poi.lng,
      item.poi.lat,
      item.poi.category,
      item.poi.stay_minutes,
      item.poi.closed_info,
      item.poi.reservation_note,
      item.poi.notes,
      item.cost,
      now
    );
    cdByDay[item.dayId].push({
      id: stopId,
      day_id: item.dayId,
      lng: item.poi.lng,
      lat: item.poi.lat,
      modeToNext: item.modeToNext,
    });
  }

  for (const [dayId, list] of Object.entries(cdByDay)) {
    for (let i = 0; i < list.length - 1; i += 1) {
      const from = list[i];
      const to = list[i + 1];
      const seg = estimateRouteSegment(from, to, from.modeToNext || 'transit');
      insertSeg.run(
        crypto.randomUUID(),
        cdTripId,
        dayId,
        from.id,
        to.id,
        seg.travel_mode,
        seg.distance_m,
        seg.duration_sec,
        seg.polyline_json,
        seg.source,
        now
      );
    }
  }
}
