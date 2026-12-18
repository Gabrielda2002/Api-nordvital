# Handoff de frontend — Retiro de tickets de infraestructura y SST

La API elimina los módulos de tickets de infraestructura y de tickets SST. El motivo y el alcance están en [spec.md](spec.md), y el orden de publicación en [plan.md](plan.md).

## 1. Qué debe hacer el frontend

1. Retirar las pantallas, menús y accesos directos de ambos módulos.
2. Retirar todas las llamadas de la sección 2.
3. Publicar **a la vez** que el backend, junto con la nueva Mesa de Ayuda. Si el frontend sale después, esas pantallas fallarán con `404`.

Las notificaciones ya enviadas sobre estos tickets se conservan. Si alguna enlaza a una pantalla retirada, el frontend debe evitar que termine en una página rota.

## 2. Operaciones retiradas

Todas responden `404`, con o sin sesión. El cuerpo es la respuesta por defecto del servidor en HTML, no un JSON con `message`. Las rutas llevan el prefijo habitual de la API (`/api/v1`).

### Infraestructura

**Tickets**

- `GET /infrastructure-tickets`
- `GET /infrastructure-tickets/table`
- `GET /infrastructure-tickets/user/:id`
- `GET /infrastructure-tickets/:id`
- `POST /infrastructure-tickets`
- `PUT /infrastructure-tickets/:id`
- `DELETE /infrastructure-tickets/:id`

**Comentarios**

- `GET /infrastructure-comments`
- `GET /infrastructure-comments/ticket/:id`
- `GET /infrastructure-comments/:id`
- `POST /infrastructure-comments`
- `POST /infrastructure-comments/change-status`
- `PUT /infrastructure-comments/:id`
- `DELETE /infrastructure-comments/:id`

**Adjuntos**

- `GET /infrastructure-attachments/ticket/:ticketId`
- `GET /infrastructure-attachments/download/:token`
- `GET /infrastructure-attachments/:attachmentId`
- `POST /infrastructure-attachments/token/:id/access-token`
- `POST /infrastructure-attachments/ticket/:ticketId`
- `DELETE /infrastructure-attachments/:attachmentId`

**Categorías**

- `POST /infrastructure-categories`
- `GET /infrastructure-categories/:id`
- `POST /infrastructure-categories/create`
- `PUT /infrastructure-categories/:id`
- `DELETE /infrastructure-categories/:id`

### SST

**Tickets**

- `GET /sst-tickets`
- `GET /sst-tickets/table`
- `GET /sst-tickets/user/:id`
- `GET /sst-tickets/:id`
- `POST /sst-tickets`
- `PUT /sst-tickets/:id`
- `DELETE /sst-tickets/:id`

**Comentarios**

- `GET /sst-comments`
- `GET /sst-comments/ticket/:id`
- `GET /sst-comments/:id`
- `POST /sst-comments`
- `POST /sst-comments/status`
- `PUT /sst-comments/:id`
- `DELETE /sst-comments/:id`

**Adjuntos**

- `GET /sst-attachments/ticket/:ticketId`
- `GET /sst-attachments/download/:token`
- `GET /sst-attachments/:attachmentId`
- `POST /sst-attachments/token/:id/access-token`
- `POST /sst-attachments/ticket/:ticketId`
- `DELETE /sst-attachments/:attachmentId`

**Categorías**

- `POST /sst-categories`
- `GET /sst-categories/:id`
- `PUT /sst-categories/:id`
- `DELETE /sst-categories/:id`

`POST /sst-categories` estaba registrada dos veces, para listar y para crear, y solo respondía la de listar. Por eso son 50 rutas registradas y 49 operaciones distintas.

## 3. Qué no cambia

- Los tickets de Sistemas (`/tickets` y sus rutas relacionadas).
- Los eventos del calendario (`/events`): los roles Coordinador SST (24) y Auxiliar SST (25) siguen pudiendo crear y editar.
- Los roles 22, 23, 24 y 25 siguen existiendo.

## 4. Reemplazo

Esta entrega no define rutas nuevas. El contrato de la nueva Mesa de Ayuda se entregará con su propia spec.
