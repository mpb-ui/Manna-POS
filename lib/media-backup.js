import { isR2Image } from './media-references.js';

// Keep the encrypted export portable. Internal snapshots keep the immutable
// references, while a downloadable archive includes the referenced bytes.
export async function includeBackupMedia(data, media) {
  async function databaseImage(file, purpose) {
    const bytes = await media.read(file, purpose);
    const { objectKey, ...metadata } = file;
    return { ...metadata, storage: 'database', dataUrl: `data:${file.type};base64,${bytes.toString('base64')}` };
  }

  const orders = [];
  for (const order of data.orders) {
    if (!order.payments?.some(payment => isR2Image(payment.poAttachment))) {
      orders.push(order);
      continue;
    }
    const payments = [];
    for (const payment of order.payments) {
      payments.push(isR2Image(payment.poAttachment)
        ? { ...payment, poAttachment: await databaseImage(payment.poAttachment, 'po') } : payment);
    }
    orders.push({ ...order, payments });
  }

  const campaign = data.homeCampaign;
  if (!campaign?.items?.some(row => isR2Image(row.thumbnailMeta))) return { ...data, orders };
  const items = [];
  for (const row of campaign.items) {
    if (!isR2Image(row.thumbnailMeta)) {
      items.push(row);
      continue;
    }
    const { dataUrl, ...thumbnailMeta } = await databaseImage(row.thumbnailMeta, 'campaign');
    items.push({ ...row, thumbnail: dataUrl, thumbnailMeta });
  }
  return { ...data, orders, homeCampaign: { ...campaign, items } };
}
