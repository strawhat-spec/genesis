CREATE TABLE IF NOT EXISTS blocks(height INTEGER PRIMARY KEY, previous TEXT, record TEXT, proposer TEXT, votes TEXT, public TEXT, signature TEXT, digest TEXT UNIQUE, created TEXT DEFAULT CURRENT_TIMESTAMP);
PRAGMA user_version=1;
