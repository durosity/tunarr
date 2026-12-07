ALTER TABLE `music_video_metadata` ADD `year_musicbrainz` integer;--> statement-breakpoint
ALTER TABLE `music_video_metadata` ADD `musicbrainz_checked_at` integer;--> statement-breakpoint
ALTER TABLE `music_video_metadata` ADD `override_year` integer;--> statement-breakpoint
ALTER TABLE `music_video_metadata` ADD `override_genres` text;--> statement-breakpoint
ALTER TABLE `music_video_metadata` ADD `override_christmas` integer;