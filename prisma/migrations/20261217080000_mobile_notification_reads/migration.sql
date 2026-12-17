-- Track per-employee notification read status for Mobile Notification Inbox.
-- Supports both individual read receipts (`employee_notification_reads`) and
-- O(1) "mark all as read" watermark (`employees.notifications_read_all_id`).

-- AlterTable
ALTER TABLE "employees"
  ADD COLUMN "notifications_read_all_id" BIGINT,
  ADD COLUMN "notifications_read_all_at" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "employee_notification_reads" (
  "employee_id" UUID NOT NULL,
  "notification_id" BIGINT NOT NULL,
  "read_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "employee_notification_reads_pkey" PRIMARY KEY ("employee_id", "notification_id")
);

-- CreateIndex
CREATE INDEX "employee_notification_reads_notification_id_idx"
  ON "employee_notification_reads"("notification_id");

-- CreateIndex
CREATE INDEX "notification_logs_status_target_topic_id_idx"
  ON "notification_logs"("status", "target_topic", "id");

-- AddForeignKey
ALTER TABLE "employee_notification_reads"
  ADD CONSTRAINT "employee_notification_reads_employee_id_fkey"
  FOREIGN KEY ("employee_id") REFERENCES "employees"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_notification_reads"
  ADD CONSTRAINT "employee_notification_reads_notification_id_fkey"
  FOREIGN KEY ("notification_id") REFERENCES "notification_logs"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
