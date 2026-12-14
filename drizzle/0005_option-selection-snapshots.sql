CREATE TABLE `option_selection_snapshots` (
	`expiry` text NOT NULL,
	`tradingsymbol` text NOT NULL,
	`calculated_at` text NOT NULL,
	`payload` text NOT NULL,
	PRIMARY KEY(`expiry`, `tradingsymbol`, `calculated_at`)
);
