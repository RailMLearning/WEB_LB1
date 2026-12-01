package ru.itmo.students.api;

import jakarta.enterprise.context.RequestScoped;
import jakarta.inject.Inject;
import jakarta.json.Json;
import jakarta.json.JsonArray;
import jakarta.json.JsonString;
import jakarta.json.JsonValue;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import java.io.StringReader;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import ru.itmo.students.repository.StudentEvents;

@Path("/internal/realtime/events")
@RequestScoped
@Produces(MediaType.APPLICATION_JSON)
public class RealtimeResource {
    @Inject
    private StudentEvents events;

    @GET
    public String pending(@HeaderParam("X-Realtime-Service") String secret) {
        authorize(secret);
        return "[" + String.join(",", events.pending()) + "]";
    }

    @POST
    @Consumes(MediaType.APPLICATION_JSON)
    public Response acknowledge(@HeaderParam("X-Realtime-Service") String secret, String body) {
        authorize(secret);
        events.acknowledge(readIds(body));
        return Response.noContent().build();
    }

    private List<String> readIds(String body) {
        try (var reader = Json.createReader(new StringReader(body))) {
            JsonArray input = reader.readArray();
            if (input.size() > 100) throw new IllegalArgumentException();
            List<String> ids = new ArrayList<>();
            for (JsonValue value : input) {
                if (!(value instanceof JsonString id) || id.getString().length() != 36)
                    throw new IllegalArgumentException();
                ids.add(UUID.fromString(id.getString()).toString());
            }
            return ids;
        } catch (RuntimeException error) {
            throw new ApiException(400, null, "Ожидается список идентификаторов событий.");
        }
    }

    private void authorize(String secret) {
        String expected = System.getenv("REALTIME_SERVICE_SECRET");
        if (expected == null || expected.length() < 32 || secret == null
                || !MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8),
                        secret.getBytes(StandardCharsets.UTF_8))) {
            throw new ApiException(403, null, "Недостаточно прав.");
        }
    }
}
