export const CANCELLATION_REASONS = Object.freeze({
  SPECIFICATION_CHANGE: 'Perubahan spesifikasi customer',
  INPUT_ERROR: 'Kesalahan input pesanan',
  CUSTOMER_CANCELLED: 'Customer membatalkan pesanan',
  MATERIAL_UNAVAILABLE: 'Bahan tidak tersedia',
  OTHER: 'Lainnya'
});

export const CANCELLATION_LABELS = Object.freeze({
  PENDING: 'Pengajuan Pembatalan',
  APPROVED: 'Pesanan Dibatalkan',
  REJECTED: 'Ditolak',
  WITHDRAWN: 'Ditarik'
});

export const CANCELLATION_LOCK_MESSAGE = 'Pesanan sedang dalam pengajuan pembatalan.';

export function cancellationLocked(order) {
  return Boolean(order?.cancellationPending || order?.cancellationRequests?.at(-1)?.status === 'PENDING');
}

export function assertCancellationUnlocked(order) {
  if (cancellationLocked(order)) {
    throw Object.assign(new Error(CANCELLATION_LOCK_MESSAGE), { status: 409, code: 'CANCELLATION_PENDING' });
  }
}
