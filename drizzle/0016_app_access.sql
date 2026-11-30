CREATE TABLE `app_access` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`contact_id` text NOT NULL,
	`email` text NOT NULL,
	`status` text NOT NULL,
	`plan` text NOT NULL,
	`period_end` integer,
	`last_login_at` integer,
	`login_count` integer DEFAULT 0 NOT NULL,
	`synced_at` integer,
	`sync_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `app_access_contact_uidx` ON `app_access` (`contact_id`);--> statement-breakpoint
CREATE INDEX `app_access_email_idx` ON `app_access` (`email`);--> statement-breakpoint
CREATE INDEX `app_access_workspace_idx` ON `app_access` (`workspace_id`);--> statement-breakpoint
CREATE TABLE `sync_cursors` (
	`name` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL
);
