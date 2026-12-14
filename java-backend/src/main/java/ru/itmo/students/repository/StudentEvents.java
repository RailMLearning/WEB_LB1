package ru.itmo.students.repository;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.json.Json;
import jakarta.json.JsonObjectBuilder;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import jakarta.transaction.Transactional;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import ru.itmo.students.dto.StudentDto;
import ru.itmo.students.dto.UserDto;

@ApplicationScoped
@Transactional
public class StudentEvents {
    private final boolean enabled;

    public StudentEvents() {
        String secret = System.getenv("REALTIME_SERVICE_SECRET");
        this.enabled = secret != null && secret.length() >= 32;
    }

    @PersistenceContext(unitName = "students")
    private EntityManager em;

    public void record(String action, UserDto actor, StudentDto student, String previousIsu) {
        if (!enabled) return;
        String id = UUID.randomUUID().toString();
        JsonObjectBuilder event = Json.createObjectBuilder()
                .add("id", id)
                .add("type", "student." + action)
                .add("at", Instant.now().toString())
                .add("actor", Json.createObjectBuilder()
                        .add("id", actor.id().toString())
                        .add("username", actor.username()))
                .add("student", Json.createObjectBuilder()
                        .add("isu", student.isu)
                        .add("fio", student.fio));
        if (previousIsu != null && !previousIsu.equals(student.isu))
            event.add("previousIsu", previousIsu);

        em.createNativeQuery("INSERT INTO student_event_outbox (event_id, payload) VALUES (:id, :payload)")
                .setParameter("id", id)
                .setParameter("payload", event.build().toString())
                .executeUpdate();
    }

    public List<String> pending() {
        List<?> rows = em.createNativeQuery(
                        "SELECT payload FROM student_event_outbox ORDER BY sequence_id")
                .setMaxResults(100)
                .getResultList();
        List<String> payloads = new ArrayList<>(rows.size());
        for (Object row : rows) payloads.add((String) row);
        return payloads;
    }

    public void acknowledge(List<String> ids) {
        if (ids == null || ids.isEmpty()) return;
        em.createNativeQuery("DELETE FROM student_event_outbox WHERE event_id IN (:ids)")
                .setParameter("ids", ids)
                .executeUpdate();
    }
}
