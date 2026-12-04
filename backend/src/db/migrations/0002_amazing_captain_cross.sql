ALTER TABLE `tasks` ADD `sort_order` real DEFAULT 0 NOT NULL;
--> statement-breakpoint
UPDATE `tasks` SET `sort_order` = `created_at`;