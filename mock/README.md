# mock 假数据说明（M0-2）

- 共 **17 个集合文件** + 1 个订单六态回放文件 `orders-states.json`。
- 每个集合 3~5 条，字段**严格等于** `docs/数据模型.md` 契约（含 `_id/createdAt/updatedAt/deleted` 通用字段），无契约外字段。
- **时间**：JSON 中为 ISO 字符串，落库时一律转 `db.serverDate()`。
- **金额**：一律 integer **分**（如 `12000` = ¥120.00），不出现浮点。
- **身份**：`userId` 为内部用户 ID（`user_demo_001`），真实云函数只认 `OPENID`。
- **订单六态**：`orders-states.json` 六条依次覆盖 `pending_pay / pending_meet / completed / cancelled / refunding / refunded`，用于 F4-03 状态机回放；状态键为 **[假设·M2 与云端对齐]**。
- **标记为 [假设] 的字段**：orders / conversations / messages / wants / wallets / transactions / credit_records / coupons / points_records / reports / activities / audit_logs 全部由 A 裁定；campuses 亦为 A 裁定。
- **口径缺口**：`categories` 未纳入 17 集合，未提供 mock 文件；`categorySvc.list` 由 `utils/request.js` 内置常量返回。
- 用途：`utils/request.js` 在 `CLOUD_ENV` 未配置时读取本目录，页面可零后端跑通。
