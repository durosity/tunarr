CREATE TABLE `channel_alternate_stash` (
	`channel_uuid` text PRIMARY KEY NOT NULL,
	`alternate_uuid` text NOT NULL,
	`status` text NOT NULL,
	`stash` text NOT NULL,
	`applied_at` integer NOT NULL,
	FOREIGN KEY (`channel_uuid`) REFERENCES `channel`(`uuid`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `channel` ADD `alternate_of_channel_id` text REFERENCES channel(uuid);--> statement-breakpoint
ALTER TABLE `channel` ADD `alternate_order` integer;