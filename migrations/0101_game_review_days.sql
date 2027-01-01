-- Remember only the latest answer shown for each position. Reading a game
-- creates no practice encounter and does not invalidate dashboard results.
CREATE TABLE game_review_days (
  player_id TEXT NOT NULL,
  mistake_id TEXT NOT NULL,
  day TEXT NOT NULL,
  PRIMARY KEY (player_id, mistake_id),
  FOREIGN KEY (player_id, mistake_id) REFERENCES player_mistakes(player_id, id) ON DELETE CASCADE
);
