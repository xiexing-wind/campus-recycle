/**
 * 枚举常量（依据 TSK-M0-01@v1 第 9 条 / v2.0 第 6.2 节字段枚举）
 * 约定：只放枚举对象 + 中文 label 映射；键值与文档一致，不自增。
 * [假设] ORDER_STATUS 的英文键由 A 依 F4-03 状态机命名，待云端确认后回填。
 */

/* 成色（items.condition） */
const CONDITION = {
  NEW: 'new',
  GOOD: 'good',
  FAIR: 'fair',
  WORN: 'worn'
};

const CONDITION_LABEL = {
  new: '全新',
  good: '良好',
  fair: '一般',
  worn: '有磨损'
};

/* 交易方式（items.tradeModes） */
const TRADE_MODE = {
  BUY: 'buy',
  BARTER: 'barter',
  RENT: 'rent'
};

const TRADE_MODE_LABEL = {
  buy: '购买',
  barter: '换物',
  rent: '拼货租用'
};

/* 物品状态（items.status） */
const ITEM_STATUS = {
  DRAFT: 'draft',
  ON_SALE: 'on_sale',
  RENTING: 'renting',
  SOLD: 'sold',
  OFF_SALE: 'off_sale'
};

const ITEM_STATUS_LABEL = {
  draft: '草稿',
  on_sale: '在架',
  renting: '出租中',
  sold: '已售',
  off_sale: '已下架'
};

/* 拼货单状态（rentals.status） */
const RENTAL_STATUS = {
  DEPOSIT_FROZEN: 'deposit_frozen',
  USING: 'using',
  RETURNED: 'returned',
  INSPECTING: 'inspecting',
  SETTLED: 'settled',
  DISPUTED: 'disputed',
  CANCELLED: 'cancelled'
};

const RENTAL_STATUS_LABEL = {
  deposit_frozen: '押金冻结',
  using: '使用中',
  returned: '已归还',
  inspecting: '验货中',
  settled: '已结算',
  disputed: '纠纷中',
  cancelled: '已取消'
};

/* 订单状态（orders.status）—— [假设] 待云端确认 */
const ORDER_STATUS = {
  PENDING_PAY: 'pending_pay',
  PENDING_MEET: 'pending_meet',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  REFUNDING: 'refunding',
  REFUNDED: 'refunded'
};

const ORDER_STATUS_LABEL = {
  pending_pay: '待付款',
  pending_meet: '待面交',
  completed: '已完成',
  cancelled: '已取消',
  refunding: '退款中',
  refunded: '已退款'
};

/* 笔记可见性（items.noteVisibility / notes.visibility） */
const NOTE_VISIBILITY = {
  PRIVATE: 'private',
  PUBLIC: 'public',
  AFTER_DEAL: 'after_deal'
};

const NOTE_VISIBILITY_LABEL = {
  private: '仅自己',
  public: '公开',
  after_deal: '交易后公开'
};

module.exports = {
  CONDITION,
  CONDITION_LABEL,
  TRADE_MODE,
  TRADE_MODE_LABEL,
  ITEM_STATUS,
  ITEM_STATUS_LABEL,
  RENTAL_STATUS,
  RENTAL_STATUS_LABEL,
  ORDER_STATUS,
  ORDER_STATUS_LABEL,
  NOTE_VISIBILITY,
  NOTE_VISIBILITY_LABEL
};
