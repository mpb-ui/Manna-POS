export const isR2Image = image => image?.storage === 'r2';

function mediaUrl(purpose, ...ids) {
  return ['/api/media', purpose, ...ids.map(encodeURIComponent)].join('/');
}

export function purchaseOrderImage(orderId, payment) {
  if (!isR2Image(payment.poAttachment)) return payment.poAttachment || null;
  const { objectKey, ...metadata } = payment.poAttachment;
  return { ...metadata, dataUrl: mediaUrl('po', orderId, payment.id) };
}

export function campaignThumbnail(row) {
  if (!isR2Image(row.thumbnailMeta)) return row;
  const { objectKey, ...metadata } = row.thumbnailMeta;
  return { ...row, thumbnailMeta: metadata, thumbnail: mediaUrl('campaign', row.id, metadata.id) };
}
