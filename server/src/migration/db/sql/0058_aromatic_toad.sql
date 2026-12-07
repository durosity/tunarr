CREATE TABLE `music_video_metadata` (
	`file_key` text PRIMARY KEY NOT NULL,
	`artist` text,
	`title` text,
	`year` integer,
	`genres` text,
	`match_count` integer DEFAULT 0 NOT NULL,
	`christmas` integer DEFAULT false NOT NULL,
	`status` text NOT NULL,
	`source` text DEFAULT 'itunes' NOT NULL,
	`looked_up_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `music_video_metadata_status_idx` ON `music_video_metadata` (`status`);--> statement-breakpoint
CREATE INDEX `music_video_metadata_year_idx` ON `music_video_metadata` (`year`);--> statement-breakpoint
ALTER TABLE `channel` ADD `music_rule` text;