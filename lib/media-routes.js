import { paymentHistoryVisible } from '../public/order-rules.js';
import { visibleCampaignItems } from '../public/campaign-rules.js';
import { hasPermission, orderVisibleToUser } from './access.js';
import { canManageCampaign, readCampaign } from './home-campaign.js';
import { isR2Image } from './media-references.js';
import { canReadReportedPurchaseOrder } from './reports.js';

export function registerMediaRoutes(app, { store, media }) {
  function imageRoute(path, purpose, findImage) {
    app.get(path, async (req, res, next) => {
      try {
        const file = findImage(await store.read(), req);
        if (!isR2Image(file)) return res.status(404).json({ error: 'Berkas tidak ditemukan.' });
        const bytes = await media.read(file, purpose);
        res.set('Cache-Control', 'private, no-store').type(file.type).send(bytes);
      } catch (error) { next(error); }
    });
  }

  imageRoute('/api/media/po/:orderId/:paymentId', 'po', (state, req) => {
    const order = state.orders.find(row => row.id === req.params.orderId);
    const payment = order?.payments?.find(row => row.id === req.params.paymentId && row.type === 'PO');
    if (!payment) return null;
    const orderAccess = orderVisibleToUser(order, req.user) && hasPermission(req.user, 'projects.money') &&
      paymentHistoryVisible(req.user.role);
    return orderAccess || canReadReportedPurchaseOrder(order, payment, req.user) ? payment.poAttachment : null;
  });

  imageRoute('/api/media/campaign/:itemId/:imageId', 'campaign', (state, req) => {
    const campaign = readCampaign(state);
    const rows = canManageCampaign(req.user) ? campaign.items || []
      : hasPermission(req.user, 'pos.view') ? visibleCampaignItems(campaign, state.products) : [];
    return rows.find(row => row.id === req.params.itemId && row.thumbnailMeta?.id === req.params.imageId)?.thumbnailMeta;
  });
}
