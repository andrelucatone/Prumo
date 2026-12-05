ALTER TABLE `settings` ADD COLUMN `public_url` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `settings` ADD COLUMN `launch_steps_json` text DEFAULT '{}' NOT NULL;
