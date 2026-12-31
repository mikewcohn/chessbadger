-- Apply after deploying the client and Functions that no longer use mistake_log.
-- Keep the original classification and preserve additional comments in entry order.
UPDATE player_mistakes AS m
SET notes = (
  SELECT coalesce(group_concat(comment, char(10) || char(10)), '')
  FROM (
    SELECT m.notes AS comment
    UNION ALL
    SELECT json_extract(value, '$.notes') FROM json_each(m.observations_json)
  ) WHERE comment <> ''
), revision = revision + 1
WHERE json_array_length(observations_json) > 0;

DROP VIEW mistake_log;
ALTER TABLE player_mistakes DROP COLUMN observations_json;
