CREATE TABLE student_event_outbox (
    sequence_id BIGSERIAL PRIMARY KEY,
    event_id VARCHAR(36) NOT NULL UNIQUE,
    payload TEXT NOT NULL
);
