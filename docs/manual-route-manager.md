# Manual de Usuario — ROUTE_MANAGER (Encargado de Ruta)
## RutaPay · Plataforma de Microcréditos de Ruta

---

## ¿Qué puede hacer el Encargado de Ruta?

El encargado es el responsable directo del cobro en calle. Desde RutaPay puede registrar clientes, crear préstamos, cobrar cuotas y rendir cuentas diariamente al administrador mediante la liquidación.

Solo tiene acceso a los datos de **sus propias rutas**.

---

## 1. Inicio de Sesión

1. Abre la app en tu celular o desde el navegador.
2. Ingresa tu **correo electrónico** o **número de documento** y tu **contraseña**.
3. Haz clic en **Ingresar**.

> La app funciona como una aplicación instalada en tu celular (sin necesidad de ir a la tienda de apps). Si es la primera vez, tu navegador te ofrecerá "Instalar en pantalla de inicio".

---

## 2. Panel Principal (Overview)

Al ingresar verás el resumen de tu ruta:
- Cuotas pendientes para hoy
- Pagos cobrados hoy
- Cuotas en mora
- Balance disponible para prestar

---

## 3. Mis Rutas

### 3.1 Ver mis rutas
- Ve al menú **Rutas**.
- Verás solo las rutas que te están asignadas.

### 3.2 Ver resumen de una ruta
Al abrir una ruta verás:
- Número de clientes
- Préstamos activos
- Capital disponible para prestar
- Cartera total (lo que te deben en total)
- Cuotas vencidas sin pagar
- Últimos pagos registrados

---

## 4. Gestión de Clientes

### 4.1 Ver clientes
- Ve al menú **Clientes**.
- Solo verás los clientes vinculados a tus rutas.
- Puedes buscar por nombre, documento o correo.

### 4.2 Registrar un cliente nuevo

**Opción A — Registrarlo tú directamente:**
1. Ve a **Clientes → Nuevo cliente**.
2. Ingresa los datos: nombre, documento, teléfono, dirección.
3. Selecciona la ruta a la que pertenece.
4. Haz clic en **Crear cliente**.

**Opción B — El cliente se registra solo (enlace de registro):**
1. Abre la ruta correspondiente.
2. Copia el **link de registro** que aparece en la parte superior.
3. Envíaselo al cliente por WhatsApp o mensaje de texto.
4. El cliente llena el formulario y queda vinculado a tu ruta automáticamente.

### 4.3 Ver ficha del cliente
Al abrir un cliente verás:
- Sus datos personales
- Sus préstamos activos con estado y próxima cuota
- Historial de pagos

---

## 5. Préstamos

### 5.1 Ver préstamos
- Ve al menú **Préstamos**.
- Solo verás los préstamos de tus clientes en tus rutas.

### 5.2 Crear un préstamo nuevo
1. Ve a **Préstamos → Nuevo préstamo**.
2. Selecciona la ruta y el cliente.
3. Configura el préstamo:

| Campo | Descripción | Ejemplo |
|-------|-------------|---------|
| Capital | Dinero que le prestas | $500.000 |
| Tasa de interés | % mensual | 20 (= 20% mensual) |
| Número de cuotas | Cuántos pagos hará | 4 |
| Frecuencia | Cada cuánto paga | Semanal |
| Fecha de inicio | Cuándo empieza a pagar | 17/04/2026 |

4. La pantalla te mostrará automáticamente:
   - Cuánto paga en cada cuota
   - Total de intereses que pagarás
   - Total a devolver
   - Fecha del último pago
5. Haz clic en **Crear préstamo**.

> No se puede prestar más del efectivo que tiene la ruta en caja. Si no alcanza, pide al administrador que acredite la ruta.

### 5.3 Ver plan de cuotas de un préstamo
1. Abre el préstamo.
2. En la sección **Plan de pagos** verás la tabla de cuotas:
   - Número de cuota
   - Fecha límite de pago
   - Monto a cobrar
   - Recargo por mora, si se aplicó
   - Total a cobrar esa cuota
   - Estado: PENDIENTE / PAGADA / EN MORA / PARCIAL

---

## 6. Registro de Pagos

### 6.1 Registrar un pago desde el préstamo
1. Abre el préstamo del cliente.
2. En la sección **Plan de pagos**, selecciona la cuota que va a pagar.
3. Haz clic en **Registrar pago**.
4. Ingresa el monto que el cliente te entrega.
5. Selecciona el método: **Efectivo** o **Transferencia**.
6. Opcionalmente agrega una nota.
7. Haz clic en **Confirmar pago**.

> **Importante:** si el cliente debe cuotas anteriores vencidas, el sistema aplicará el pago primero a las más antiguas (FIFO). Así se garantiza que no queden deudas acumuladas sin cubrir.

### 6.2 Recargos por mora

En el préstamo verás el botón **Aplicar recargo** en las cuotas vencidas y la sección **Recargos por mora** con el recargo por plazo vencido. El sistema te muestra el valor exacto antes de confirmar.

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

### 6.3 Ver historial de pagos
- Ve al menú **Pagos** para ver todos los pagos que has registrado.

---

## 7. Caja y Cierre Diario (Tesorería)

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

### 7.1 Registrar un gasto
En el detalle de tu ruta, sección **Libro de caja**, haz clic en **Gasto**, escribe el monto y el concepto. No puede superar el efectivo en caja.

### 7.2 Enviar el cierre del día
1. Ve al menú **Tesorería**, sección **Cierre de caja del día**.
2. Revisa el resumen: caja al iniciar el día, cobros en efectivo, préstamos, gastos, créditos y entregas, y la **caja esperada al cierre**.
3. Cuenta el efectivo que tienes en mano y escríbelo en **Efectivo contado**.
4. Si hay faltante o sobrante, el sistema te lo muestra y debes explicarlo en la nota.
5. Haz clic en **Enviar cierre del día**.

> Las transferencias del día se muestran aparte: no las cuentes en tu efectivo.

### 7.3 Si el administrador rechaza el cierre
1. Verás el motivo del rechazo.
2. Corrige lo necesario (por ejemplo, registra un gasto que faltaba) y vuelve a enviar el cierre.

---

## 8. Notificaciones

La app te enviará alertas sobre:
- Cuotas que vencen hoy o mañana
- Cuotas que cayeron en mora
- Respuesta del administrador a tu liquidación

> Para recibir notificaciones en tu celular aunque la app esté cerrada, acepta el permiso de notificaciones cuando el navegador lo solicite.

---

## 9. Usar la App sin Internet (Modo Offline)

RutaPay funciona sin conexión para consultar información ya cargada. Cuando recuperes la señal, los datos se sincronizan automáticamente.

> Para registrar pagos nuevos sí necesitas conexión a internet.

---

## 10. Cierre de Sesión

- Toca tu nombre en el menú.
- Selecciona **Cerrar sesión**.

---

## Resumen de Tareas Diarias del Encargado

| Momento | Tarea |
|---------|-------|
| Inicio del día | Revisar cuotas pendientes del día en Overview |
| Durante el cobro | Registrar cada pago desde el préstamo del cliente |
| Al otorgar un préstamo | Crear el préstamo con los parámetros acordados |
| Al final del día | Enviar la liquidación desde Tesorería |
| Ante un rechazo | Revisar nota del admin y reenviar la liquidación |
