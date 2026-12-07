ALTER TABLE `channel` ADD `mirror_of_channel_id` text REFERENCES channel(uuid) ON DELETE set null;
