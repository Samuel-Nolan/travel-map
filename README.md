# 路书地图

为朋友出游规划路线的共享地图应用。

## 功能

- 创建路书，分享链接供朋友查看
- 输入暗号后协作编辑
- 将地点加入备选池，按天规划路线
- 查看交通路线，记录备注并上传图片
- 支持高德地图和离线地图

## 本地启动

需要 Node.js 24。

```bash
npm ci
npm run dev
```

## 生产运行

```bash
npm run build
npm start
```

默认访问地址为 `http://localhost:3001`。

## 配置

可在项目根目录的 `.env` 中设置端口、数据库路径和高德地图参数。

```env
PORT=3001
DB_PATH=./data/travel.db
AMAP_KEY=
AMAP_JSCODE=
AMAP_WEB_KEY=
```

不填写高德参数时使用离线地图。

## 数据

路书保存在 `data/travel.db`，图片保存在 `data/uploads/`。备份时请先停止服务，再备份整个 `data/`。