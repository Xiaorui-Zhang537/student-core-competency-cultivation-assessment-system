-- Manual pilot setup. Select the intended pilot database first.
-- Leave @pilot_model NULL for a read-only preview. Set it explicitly in this session to opt in.
SELECT model_id, visible, default_model FROM ai_model_visibility
WHERE surface = 'grading' AND audience = 'teacher' ORDER BY model_id;

-- Example (run separately before this file): SET @pilot_model = 'qwen/qwen3.7-plus';
-- Only insert missing policies. Never override a hidden row or change an existing default.
INSERT INTO ai_model_visibility (surface, audience, model_id, visible, default_model)
SELECT 'grading', 'teacher', @pilot_model, 1, 0
WHERE @pilot_model IN ('volc/doubao-seed-2.0-pro', 'volc/doubao-seed-2.1-pro',
                        'volc/doubao-seed-2.1-lite', 'qwen/qwen3.7-plus', 'qwen/qwen3.7-flash')
AND NOT EXISTS (
    SELECT 1 FROM ai_model_visibility
    WHERE surface = 'grading' AND audience = 'teacher' AND model_id = @pilot_model
);
SET @pilot_model = NULL;

SELECT model_id, visible, default_model FROM ai_model_visibility
WHERE surface = 'grading' AND audience = 'teacher' ORDER BY model_id;
