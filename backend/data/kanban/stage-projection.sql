-- Both backend hosts bind the same ordered stage facts, column and optional cursor.
-- Each stage is [key, label, status, turns, tokens, budget, progress, exceeded, children].
-- Each child is [status, hasNote, optional]. Older hosts omit the last flag.
WITH stages AS (
  SELECT CAST(key AS INTEGER) AS position,
         json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS label,
         json_extract(value, '$[2]') AS state, json_extract(value, '$[3]') AS turns,
         json_extract(value, '$[4]') AS tokens, json_extract(value, '$[5]') AS budget,
         json_extract(value, '$[6]') AS progress, json_extract(value, '$[7]') AS exceeded,
         json_extract(value, '$[8]') AS children
  FROM json_each(:stages)
), steps AS (
  SELECT s.position, count(c.key) AS total, json_array_length(s.children) AS listed,
         count(CASE WHEN json_extract(c.value, '$[0]') IN ('done','na') THEN 1 END) AS passed,
         count(CASE WHEN json_extract(c.value, '$[0]') = 'gap' THEN 1 END) > 0 AS gap,
         count(CASE WHEN json_extract(c.value, '$[0]') <> 'pending' OR json_extract(c.value, '$[1]') THEN 1 END) > 0 AS started
  FROM stages s LEFT JOIN json_each(s.children) c ON NOT coalesce(json_extract(c.value, '$[2]'), 0)
  GROUP BY s.position
), facts AS (
  SELECT s.*, t.total, t.passed, t.gap, t.started,
         (t.listed > 0 AND t.total = t.passed) AS all_done
  FROM stages s JOIN steps t USING (position)
), current AS (
  SELECT * FROM facts WHERE state = 'current' OR id = :cursor
  ORDER BY (state = 'current') DESC, position LIMIT 1
), expanded AS (
  SELECT id FROM facts
  WHERE (:lane = 'doing' AND (gap OR id = (SELECT id FROM current)))
     OR (:lane = 'review' AND (gap OR NOT all_done))
     OR (:lane = 'backlog' AND position = 0 AND started AND NOT all_done)
  ORDER BY gap DESC,
           CASE WHEN :lane = 'doing' AND gap AND id = (SELECT id FROM current) THEN 0 ELSE 1 END,
           position
  LIMIT 1
)
SELECT (SELECT id FROM current) AS current_stage,
       (SELECT label FROM current) AS current_label,
       (SELECT position + 1 FROM current) AS current_index,
       coalesce((SELECT turns FROM current), 0) AS current_turns,
       (SELECT tokens FROM current) AS current_tokens,
       (SELECT CASE state WHEN 'done' THEN 100 WHEN 'current' THEN progress ELSE 0 END FROM current) AS current_progress,
       (SELECT budget FROM current) AS budget_turns,
       coalesce((SELECT exceeded FROM current), 0) AS exceeded,
       (SELECT count(*) FROM facts WHERE state = 'done') AS done_count,
       (SELECT coalesce(sum(turns),0) FROM facts) AS total_turns,
       (SELECT sum(tokens) FROM facts) AS total_tokens,
       (SELECT id FROM expanded) AS active_substage_stage,
       (SELECT json_group_array(json_array(passed, total, all_done, gap, started))
        FROM (SELECT * FROM facts ORDER BY position)) AS substeps
