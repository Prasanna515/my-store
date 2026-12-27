// Work that runs on a timer. The database calls /api/cron/run on each shop every 15 minutes
// (scripts/site-jobs.sql). Each job handles only its own shop's orders and must be safe to run
// twice at the same moment.
import { sendReviewRequests } from './review-request.js';
import { updateShipmentStatuses } from './shipment-status.js';
import { checkUnpaidOrders } from './unpaid-reminder.js';

export const JOBS = {
  unpaid_orders: checkUnpaidOrders,
  shipment_status: updateShipmentStatuses,
  review_requests: sendReviewRequests,
};
