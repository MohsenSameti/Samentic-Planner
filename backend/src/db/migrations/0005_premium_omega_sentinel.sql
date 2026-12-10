CREATE TABLE `recurrence_source_receipts` (
	`operation_id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`intent` text NOT NULL,
	`converted_series_id` text
);
