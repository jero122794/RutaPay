# Manual de Usuario — ADMIN
## RutaPay · Plataforma de Microcréditos de Ruta

---

## ¿Qué puede hacer el ADMIN?

El ADMIN gestiona operativamente su negocio. Puede crear y administrar rutas, encargados, clientes, préstamos, pagos y tesorería. Solo ve los datos de su propio negocio.

---

## 1. Inicio de Sesión

1. Abre la app en tu dispositivo o navegador.
2. Ingresa tu **correo electrónico** o **número de documento** y tu **contraseña**.
3. Haz clic en **Ingresar**.

> Si la licencia de tu negocio está próxima a vencer (menos de 30 días), verás una alerta al ingresar.
> Si la licencia venció, no podrás iniciar sesión hasta que el SUPER_ADMIN la renueve.

---

## 2. Panel Principal (Overview)

Al ingresar verás el resumen de tu negocio:
- Cartera activa total (suma de todos los préstamos activos)
- Pagos registrados hoy
- Cuotas en mora
- Balance disponible para prestar

---

## 3. Gestión de Rutas

Una **ruta** es un territorio de cobro asignado a un encargado con un capital específico para prestar.

### 3.1 Ver rutas
- Ve al menú **Rutas**.
- Verás todas las rutas de tu negocio con nombre, encargado, balance y estado.

### 3.2 Crear una ruta
1. Haz clic en **Nueva ruta**.
2. Ingresa el nombre de la ruta.
3. Selecciona el encargado (debe tener rol ROUTE_MANAGER).
4. Haz clic en **Crear**.

> El encargado debe estar registrado previamente con rol ROUTE_MANAGER en tu negocio.

### 3.3 Editar una ruta
1. Abre la ruta desde la lista.
2. Haz clic en **Editar**.
3. Puedes cambiar el nombre o reasignar el encargado.

### 3.4 Asignar capital a una ruta
El capital es el dinero que el encargado tendrá disponible para prestar en su ruta.

1. Abre la ruta.
2. Haz clic en **Agregar saldo**.
3. Ingresa el monto en pesos colombianos.
4. Opcionalmente agrega una referencia (ej: "Aporte semana 15 abril").
5. Haz clic en **Confirmar**.

> Este movimiento queda registrado en el historial de la ruta con fecha y responsable.

### 3.5 Ver resumen de una ruta
Al abrir una ruta verás:
- Clientes vinculados
- Préstamos activos
- Cartera total (capital + intereses pendientes)
- Capital disponible para prestar
- Cuotas en mora
- Últimos 100 pagos registrados

---

## 4. Gestión de Clientes

### 4.1 Ver clientes
- Ve al menú **Clientes**.
- Puedes buscar por nombre, número de documento o correo electrónico.

### 4.2 Crear un cliente
1. Haz clic en **Nuevo cliente**.
2. Completa los datos: nombre completo, número de documento, teléfono, dirección (opcional), descripción (opcional).
3. Haz clic en **Crear cliente**.

### 4.3 Ver ficha del cliente
Al abrir un cliente verás:
- Información personal
- Préstamos activos y su estado
- Historial de pagos

### 4.4 Compartir link de registro
Si prefieres que el cliente se registre solo:
1. Abre la ruta a la que pertenecerá.
2. Copia el **link de registro** (incluye el `?routeId=...`).
3. Envíaselo al cliente por WhatsApp o mensaje de texto.
4. El cliente llena el formulario y queda vinculado automáticamente a esa ruta.

---

## 5. Gestión de Préstamos

### 5.1 Ver préstamos
- Ve al menú **Préstamos**.
- Puedes buscar por nombre del cliente, documento o ID del préstamo.
- Filtra por estado: ACTIVO, COMPLETADO, EN MORA, REESTRUCTURADO.

### 5.2 Crear un préstamo
1. Ve a **Préstamos → Nuevo préstamo**.
2. Selecciona la ruta y el cliente.
3. Ingresa los parámetros:
   - **Capital prestado** (en pesos, ej: 500000)
   - **Tasa de interés** (% mensual, ej: 20 para 20%)
   - **Número de cuotas** (ej: 4)
   - **Frecuencia de pago**: Diaria, Semanal, Quincenal o Mensual
   - **Fecha de inicio** del plan de pagos
   - **Excluir fines de semana** (solo aplica para frecuencia diaria)
4. La calculadora mostrará en tiempo real:
   - Valor de cada cuota
   - Total de intereses
   - Total a pagar
   - Fecha de último pago
5. Haz clic en **Crear préstamo**.

> El plan de pagos (cronograma de cuotas) se genera automáticamente.

### 5.3 Ver plan de pagos
1. Abre el préstamo.
2. En la sección **Plan de pagos** verás cada cuota con:
   - Número de cuota
   - Fecha de vencimiento
   - Monto base
   - Mora calculada al día de hoy (si aplica)
   - Total a cobrar
   - Estado (PENDIENTE / PAGADA / EN MORA / PARCIAL)

### 5.4 Editar términos de un préstamo
Solo es posible **antes de que se registre algún pago**.

1. Abre el préstamo.
2. Haz clic en **Editar términos**.
3. Ajusta tasa, número de cuotas o frecuencia.
4. Haz clic en **Guardar**.

> El plan de pagos se regenera completamente con los nuevos parámetros.

### 5.5 Cambiar estado de un préstamo
1. Abre el préstamo.
2. Haz clic en **Cambiar estado**.
3. Selecciona el nuevo estado: ACTIVO, COMPLETADO, EN MORA o REESTRUCTURADO.

### 5.6 Eliminar un préstamo
Solo es posible si el préstamo **no tiene pagos registrados**.
1. Abre el préstamo.
2. Haz clic en **Eliminar**.
3. Confirma la acción en el modal de confirmación.

---

## 6. Gestión de Pagos

### 6.1 Ver pagos
- Ve al menú **Pagos** para ver todos los pagos del negocio ordenados por fecha.

### 6.2 Revertir un pago
Si se registró un pago por error:
1. Busca el pago en la lista.
2. Haz clic en **Revertir**.
3. Ingresa el motivo de la reversión.
4. Confirma la acción.

> La reversión descuenta el pago del cronograma y devuelve la cuota a su estado anterior.
> Solo se pueden revertir pagos vinculados a una cuota del plan de pagos.

---

## 7. Tesorería y Liquidaciones

### Cómo funciona la caja de una ruta

Cada ruta tiene un **libro de caja**: todo el efectivo que entra o sale queda registrado y el saldo es la suma del libro.

| Movimiento | Efecto en la caja |
|------------|-------------------|
| Crédito del administrador | Entra |
| Cobro en efectivo | Entra (se puede volver a prestar) |
| Préstamo desembolsado | Sale (no se puede prestar más de lo que hay en caja) |
| Gasto de ruta (gasolina, viáticos) | Sale |
| Entrega al administrador | Sale |
| Cobro anulado / préstamo eliminado | Se devuelve automáticamente |

- Los pagos por **transferencia** van a la cuenta del negocio: **no** entran a la caja del encargado.
- El libro se ve en el detalle de cada ruta, sección **Libro de caja**, con filtros por fecha y saldo después de cada movimiento.

### 7.1 Acreditar, registrar entregas y corregir
En el **Libro de caja** de la ruta:
- **Acreditar:** registra el efectivo que le entregas a la ruta para prestar.
- **Entrega:** registra el efectivo que el encargado te devuelve (no puede superar la caja).
- **Gasto:** registra un gasto de la ruta con su concepto.
- **Corregir:** cancela un crédito, entrega o gasto registrado por error. Se crea un movimiento contrario con fecha de hoy y el original queda en el historial. Préstamos y cobros no se corrigen aquí: se anula el pago o se elimina el préstamo.

### 7.2 Recalcular el libro de caja (una sola vez)
Al activar el libro, los préstamos y cobros anteriores todavía no están registrados en él. En **Tesorería** aparece el panel **Recalcular libro de caja** con el saldo actual y el saldo según el libro de cada ruta.
1. Revisa el antes y después de cada ruta.
2. Haz clic en **Aplicar recálculo** y confirma.
3. Si una ruta queda en negativo, significa que se prestó más efectivo del que se registró como crédito: acredita la diferencia si ese dinero sí se entregó.

El recálculo se puede repetir sin duplicar movimientos.

### 7.3 Revisar los cierres del día
En **Tesorería** verás la tabla de encargados con su cierre del día (puedes cambiar la fecha):
- Recaudo y préstamos del día
- **Caja esperada:** lo que el libro dice que el encargado debe tener al cierre
- **Contado:** el efectivo que el encargado declaró y el descuadre (faltante o sobrante)
- Estado: NO ENVIADO / PENDIENTE / COMPLETADO / RECHAZADO

### 7.4 Aprobar o rechazar
- **Aprobar:** si hay descuadre, el sistema te muestra el faltante o sobrante y la nota del encargado antes de confirmar.
- **Rechazar:** escribe el motivo (obligatorio). El encargado lo verá y podrá corregir y reenviar.

---

## 8. Gestión de Usuarios

1. Ve al menú **Usuarios**.
2. Desde aquí puedes:
   - Ver todos los usuarios de tu negocio
   - Crear nuevos usuarios (ADMIN, ROUTE_MANAGER)
   - Activar o desactivar cuentas

---

## 9. Cierre de Sesión

- Haz clic en tu nombre (menú lateral o superior).
- Selecciona **Cerrar sesión**.

---

## Reglas de Mora para Informar a Clientes

| Recargo | Cuándo se puede aplicar | Valor |
|---------|-------------------------|-------|
| **Cuota vencida** | Desde el día siguiente al vencimiento de la cuota, mientras no esté pagada. No aplica a la última cuota. Una vez por cuota. | El interés de esa cuota |
| **Préstamo vencido (se pasó del plazo)** | Desde el día siguiente a la fecha final del préstamo, si queda saldo. Se puede volver a aplicar cada 30 días de atraso. | Una vuelta completa del interés del préstamo, por cada periodo |

- Los recargos **no son automáticos**: los aplica el encargado o un administrador desde el préstamo.
- Los abonos parciales **no impiden** aplicar un recargo.
- El recargo por plazo vencido se suma a la cuota pendiente más antigua, así el siguiente pago lo cubre primero.
- Un administrador puede **anular** un recargo (con motivo) mientras ese valor siga sin pagar.

**Ejemplo:** préstamo de $1.000.000 al 20% en 10 cuotas semanales (interés total $466.667, $46.667 por cuota). Fecha final: 17 de febrero.
- La cuota 3 venció ayer → recargo de $46.667.
- El 18 de febrero aún debe saldo → recargo de $466.667 (periodo 1).
- El 19 de marzo sigue debiendo → aún es el periodo 1; el periodo 2 se habilita el 20 de marzo ($466.667 más).
