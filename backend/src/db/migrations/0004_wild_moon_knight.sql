CREATE TABLE `recurrence_exceptions` (
	`series_id` text NOT NULL,
	`scheduled_date` text NOT NULL,
	FOREIGN KEY (`series_id`) REFERENCES `recurrence_series`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recurrence_exceptions_series_date_idx` ON `recurrence_exceptions` (`series_id`,`scheduled_date`);--> statement-breakpoint
CREATE TABLE `recurrence_intervals` (
	`id` text PRIMARY KEY NOT NULL,
	`series_id` text NOT NULL,
	`starts_on` text NOT NULL,
	`ends_before` text,
	`rule` text NOT NULL,
	`title` text NOT NULL,
	`description` text NOT NULL,
	`project_id` text NOT NULL,
	FOREIGN KEY (`series_id`) REFERENCES `recurrence_series`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recurrence_intervals_series_start_idx` ON `recurrence_intervals` (`series_id`,`starts_on`);--> statement-breakpoint
CREATE TABLE `recurrence_series` (
	`id` text PRIMARY KEY NOT NULL,
	`effective_from` text NOT NULL,
	`ends_on` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `tasks` ADD `series_id` text REFERENCES recurrence_series(id);--> statement-breakpoint
ALTER TABLE `tasks` ADD `scheduled_date` text;--> statement-breakpoint
CREATE UNIQUE INDEX `tasks_series_scheduled_idx` ON `tasks` (`series_id`,`scheduled_date`);