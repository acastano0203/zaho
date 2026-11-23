-- =====================================================================
--  ZAHO · Verificación del flujo contable (migraciones 11 y 12)
--
--  Carga datos de prueba con las mismas funciones que usa la app y verifica:
--    1. El inventario cuadra con compras menos ventas (unidades y valor).
--    2. El saldo final de cada cuenta cuadra con sus movimientos.
--    3. Activos – Pasivos = patrimonio inicial + utilidad neta del periodo.
--    4. Un descuento a cliente y una deuda incobrable mantienen el cuadre (son gasto).
--    5. Un usuario de la app no puede cambiar a mano nada que descuadre.
--
--  Datos de prueba
--    Saldos iniciales (01/11/2026): Caja $500.000 · Nequi $300.000 · Bancolombia $1.500.000
--      Inventario: Jean clásico 10 × $40.000 · Blusa seda 8 × $25.000
--      Cartera: Laura Gómez $150.000 · Por pagar: Textiles Medellín $200.000
--    Compra 1 (contado, Bancolombia): Jean 10 × $46.000 + Camiseta básica (nueva) 20 × $12.000
--    Compra 2 (crédito): Vestido lino (nuevo) 6 × $55.000 + Blusa seda 4 × $28.000
--    Venta 1 (contado, Caja): 2 Jean + 3 Camisetas
--    Venta 2 (crédito, Carolina Ruiz, abono inicial $50.000 por Nequi): 1 Vestido + 2 Blusas a $72.000 (precio editado)
--    Venta 3 (contado, Nequi, Laura Gómez): 1 Jean + 1 Vestido a $120.000 + 2 Camisetas
--    Abono: Carolina Ruiz $100.000 por Caja · Pago a Confecciones Sur $200.000 por Bancolombia
--    Gastos: Arriendo $400.000 (Bancolombia) · Transporte $30.000 (Caja)
--    Después: descuento de $20.000 a Carolina Ruiz y $50.000 incobrables de Laura Gómez
--
--  Requisitos: base sin operaciones ni saldos iniciales (recién limpiada) y un usuario
--  administrador. Pegar en Supabase → SQL Editor → Run.
--  NO DEJA DATOS: todo se deshace al final (solo muestra la tabla de resultados).
-- =====================================================================
create or replace function pg_temp.probar_flujo(p_deshacer boolean default true)
returns table (n int, chequeo text, esperado text, obtenido text, ok text)
language plpgsql as $$
declare
  v_res jsonb := '[]';
  v_admin uuid;
  c_caja uuid; c_nequi uuid; c_banco uuid;
  p_jean uuid; p_blusa uuid; p_cami uuid; p_vest uuid;
  v_c1 uuid; v_c2 uuid; v_v2 uuid; v_cc uuid; v_cp uuid;
  v_rep jsonb; v_msg text; v_err text;
  r record;
  i int := 0;
begin
  begin
    -- Usuario administrador (las funciones validan permisos)
    select p.id into v_admin from public.perfiles p join public.roles ro on ro.id = p.rol_id where ro.es_admin and p.activo limit 1;
    if v_admin is null then raise exception 'No hay un usuario administrador activo'; end if;
    perform set_config('request.jwt.claim.sub', v_admin::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);

    select id into c_caja  from public.cuentas_dinero where nombre = 'Caja' and activa;
    select id into c_nequi from public.cuentas_dinero where nombre = 'Nequi' and activa;
    select id into c_banco from public.cuentas_dinero where nombre = 'Bancolombia' and activa;

    -- 1. Saldos iniciales -------------------------------------------------
    perform public.cargar_saldos_iniciales(jsonb_build_object(
      'fecha', '2026-11-01',
      'cuentas', jsonb_build_array(
        jsonb_build_object('cuenta_id', c_caja, 'valor', 500000),
        jsonb_build_object('cuenta_id', c_nequi, 'valor', 300000),
        jsonb_build_object('cuenta_id', c_banco, 'valor', 1500000)),
      'inventario', jsonb_build_array(
        jsonb_build_object('nombre', 'Jean clásico', 'cantidad', 10, 'costo', 40000, 'precio_contado', 90000, 'precio_credito', 100000),
        jsonb_build_object('nombre', 'Blusa seda', 'cantidad', 8, 'costo', 25000, 'precio_contado', 60000, 'precio_credito', 70000)),
      'cartera', jsonb_build_array(jsonb_build_object('cliente_nombre', 'Laura Gómez', 'valor', 150000)),
      'pagar', jsonb_build_array(jsonb_build_object('proveedor_nombre', 'Textiles Medellín', 'valor', 200000))
    ));
    select id into p_jean  from public.productos where nombre = 'Jean clásico';
    select id into p_blusa from public.productos where nombre = 'Blusa seda';

    -- 2. Compras -----------------------------------------------------------
    v_c1 := public.registrar_compra(jsonb_build_object(
      'proveedor_nombre', 'Textiles Medellín', 'numero_factura', 'FV-101', 'fecha', '2026-11-05',
      'forma_pago', 'contado', 'cuenta_dinero_id', c_banco,
      'items', jsonb_build_array(
        jsonb_build_object('producto_id', p_jean, 'cantidad', 10, 'costo_unitario', 46000, 'precio_contado', 95000, 'precio_credito', 105000),
        jsonb_build_object('nombre', 'Camiseta básica', 'cantidad', 20, 'costo_unitario', 12000, 'precio_contado', 35000, 'precio_credito', 40000))));
    v_c2 := public.registrar_compra(jsonb_build_object(
      'proveedor_nombre', 'Confecciones Sur', 'numero_factura', 'CS-55', 'fecha', '2026-11-08',
      'forma_pago', 'credito', 'fecha_vencimiento', '2026-12-08',
      'items', jsonb_build_array(
        jsonb_build_object('nombre', 'Vestido lino', 'cantidad', 6, 'costo_unitario', 55000, 'precio_contado', 120000, 'precio_credito', 135000),
        jsonb_build_object('producto_id', p_blusa, 'cantidad', 4, 'costo_unitario', 28000, 'precio_contado', 65000, 'precio_credito', 75000))));
    select id into p_cami from public.productos where nombre = 'Camiseta básica';
    select id into p_vest from public.productos where nombre = 'Vestido lino';

    -- 3. Ventas ------------------------------------------------------------
    perform public.registrar_venta(jsonb_build_object(
      'fecha', '2026-11-10', 'forma_pago', 'contado', 'cuenta_dinero_id', c_caja,
      'items', jsonb_build_array(
        jsonb_build_object('producto_id', p_jean, 'cantidad', 2),
        jsonb_build_object('producto_id', p_cami, 'cantidad', 3))));
    v_v2 := public.registrar_venta(jsonb_build_object(
      'fecha', '2026-11-12', 'forma_pago', 'credito', 'cliente_nombre', 'Carolina Ruiz', 'telefono', '3001234567',
      'fecha_vencimiento', '2026-12-12', 'abono_inicial', 50000, 'cuenta_dinero_id', c_nequi,
      'items', jsonb_build_array(
        jsonb_build_object('producto_id', p_vest, 'cantidad', 1),
        jsonb_build_object('producto_id', p_blusa, 'cantidad', 2, 'precio_unitario', 72000))));
    perform public.registrar_venta(jsonb_build_object(
      'fecha', '2026-11-15', 'forma_pago', 'contado', 'cuenta_dinero_id', c_nequi,
      'cliente_id', (select id from public.clientes where nombre = 'Laura Gómez'), 'cliente_nombre', 'Laura Gómez',
      'items', jsonb_build_array(
        jsonb_build_object('producto_id', p_jean, 'cantidad', 1),
        jsonb_build_object('producto_id', p_vest, 'cantidad', 1, 'precio_unitario', 120000),
        jsonb_build_object('producto_id', p_cami, 'cantidad', 2))));

    -- Venta sin stock: debe rechazarse sin guardar nada
    v_err := null;
    begin
      perform public.registrar_venta(jsonb_build_object('fecha', '2026-11-15', 'forma_pago', 'contado', 'cuenta_dinero_id', c_caja,
        'items', jsonb_build_array(jsonb_build_object('producto_id', p_vest, 'cantidad', 50))));
    exception when others then v_err := sqlerrm;
    end;

    -- 4. Abono, pago a proveedor y gastos ---------------------------------
    select id into v_cc from public.cuentas_cobrar where venta_id = v_v2;
    perform public.registrar_abono(p_cuenta => v_cc, p_valor => 100000, p_fecha => '2026-11-18', p_cuenta_dinero => c_caja);
    select id into v_cp from public.cuentas_pagar where compra_id = v_c2;
    perform public.registrar_pago_proveedor(v_cp, 200000, c_banco, '2026-11-20', 'Abono factura CS-55');
    perform public.registrar_gasto((select id from public.conceptos_gasto where nombre = 'Arriendo'), 400000, c_banco, '2026-11-02', 'Arriendo noviembre');
    perform public.registrar_gasto((select id from public.conceptos_gasto where nombre = 'Transporte'), 30000, c_caja, '2026-11-16', 'Envío a domicilio');

    -- ================= VERIFICACIONES =================
    -- A. Venta sin stock rechazada
    i := i + 1;
    v_res := v_res || jsonb_build_object('n', i, 'chequeo', 'Venta sin stock rechazada', 'esperado', 'Error de stock',
      'obtenido', coalesce(v_err, 'Se guardó'), 'ok', v_err like 'No hay stock suficiente%');

    -- B. Inventario = inicial + compras − ventas, por producto (unidades y valor)
    for r in
      select p.nombre,
             coalesce((select sum(cantidad) from public.movimientos_inventario m where m.producto_id = p.id and m.tipo = 'inicial'), 0)
           + coalesce((select sum(cantidad) from public.compra_items ci where ci.producto_id = p.id), 0)
           - coalesce((select sum(cantidad) from public.venta_items vi where vi.producto_id = p.id), 0) as calculado,
             (select coalesce(sum(stock), 0) from public.existencias e where e.producto_id = p.id) as stock,
             coalesce((select sum(valor) from public.movimientos_inventario m where m.producto_id = p.id and m.tipo = 'inicial'), 0)
           + coalesce((select sum(subtotal) from public.compra_items ci where ci.producto_id = p.id), 0)
           - coalesce((select sum(costo_total) from public.venta_items vi where vi.producto_id = p.id), 0) as valor_calc,
             p.valor_inventario, p.costo,
             case p.nombre when 'Jean clásico' then 17 when 'Blusa seda' then 10 when 'Camiseta básica' then 15 when 'Vestido lino' then 4 end as esperado_u,
             case p.nombre when 'Jean clásico' then 731000 when 'Blusa seda' then 260000 when 'Camiseta básica' then 180000 when 'Vestido lino' then 220000 end as esperado_v
        from public.productos p order by p.nombre
    loop
      i := i + 1;
      v_res := v_res || jsonb_build_object('n', i, 'chequeo', 'Inventario ' || r.nombre || ' (inicial + compras − ventas)',
        'esperado', r.esperado_u || ' u · ' || app.cop(r.esperado_v),
        'obtenido', r.stock || ' u · ' || app.cop(r.valor_inventario) || ' (costo prom. ' || app.cop(r.costo) || ')',
        'ok', r.stock = r.calculado and r.stock = r.esperado_u and r.valor_inventario = r.valor_calc and r.valor_inventario = r.esperado_v);
    end loop;

    -- C. Saldo de cada cuenta = inicial + entradas − salidas, recalculado desde los documentos
    for r in
      select c.nombre, s.saldo,
             (select coalesce(sum(valor), 0) from public.movimientos_dinero m where m.cuenta_id = c.id and m.origen = 'inicial')
           + coalesce((select sum(v.total) from public.v_ventas v where v.forma_pago = 'contado' and v.cuenta_dinero_id = c.id), 0)
           + coalesce((select sum(a.valor) from public.abonos a where a.cuenta_dinero_id = c.id), 0)
           - coalesce((select sum(co.total) from public.compras co where co.forma_pago = 'contado' and co.cuenta_dinero_id = c.id), 0)
           - coalesce((select sum(pp.valor) from public.pagos_proveedor pp where pp.cuenta_dinero_id = c.id), 0)
           - coalesce((select sum(sa.valor) from public.salidas sa where sa.cuenta_dinero_id = c.id), 0) as desde_documentos,
             case c.nombre when 'Caja' then 865000 when 'Nequi' then 635000 when 'Bancolombia' then 200000 end as esperado
        from public.cuentas_dinero c join public.v_saldos_caja s on s.cuenta_id = c.id
       where c.activa order by c.orden
    loop
      i := i + 1;
      v_res := v_res || jsonb_build_object('n', i, 'chequeo', 'Saldo ' || r.nombre || ' = movimientos',
        'esperado', app.cop(r.esperado), 'obtenido', app.cop(r.saldo) || ' (documentos: ' || app.cop(r.desde_documentos) || ')',
        'ok', r.saldo = r.desde_documentos and r.saldo = r.esperado);
    end loop;

    -- D. Reporte del ejercicio y cuadre patrimonial
    v_rep := public.reporte_ejercicio('2026-11-01', '2026-11-30');
    i := i + 1;
    v_res := v_res || jsonb_build_object('n', i, 'chequeo', 'Total ventas (contado + crédito)', 'esperado', '$580.000 + $279.000 = $859.000',
      'obtenido', app.cop((v_rep #>> '{resultados,ventas_contado}')::numeric) || ' + ' || app.cop((v_rep #>> '{resultados,ventas_credito}')::numeric)
                  || ' = ' || app.cop((v_rep #>> '{resultados,ventas}')::numeric),
      'ok', (v_rep #>> '{resultados,ventas}')::numeric = 859000 and (v_rep #>> '{resultados,ventas_contado}')::numeric = 580000);
    i := i + 1;
    v_res := v_res || jsonb_build_object('n', i, 'chequeo', 'Costo de lo vendido', 'esperado', '$351.000',
      'obtenido', app.cop((v_rep #>> '{resultados,costo_ventas}')::numeric), 'ok', (v_rep #>> '{resultados,costo_ventas}')::numeric = 351000);
    i := i + 1;
    v_res := v_res || jsonb_build_object('n', i, 'chequeo', 'Gastos', 'esperado', '$430.000',
      'obtenido', app.cop((v_rep #>> '{resultados,gastos}')::numeric), 'ok', (v_rep #>> '{resultados,gastos}')::numeric = 430000);
    i := i + 1;
    v_res := v_res || jsonb_build_object('n', i, 'chequeo', 'Utilidad neta', 'esperado', '$78.000',
      'obtenido', app.cop((v_rep #>> '{resultados,utilidad_neta}')::numeric), 'ok', (v_rep #>> '{resultados,utilidad_neta}')::numeric = 78000);
    i := i + 1;
    v_res := v_res || jsonb_build_object('n', i, 'chequeo', 'Total activos (caja + bancos + inventario + cartera)', 'esperado', '$3.370.000',
      'obtenido', app.cop((v_rep #>> '{balance,activos}')::numeric), 'ok', (v_rep #>> '{balance,activos}')::numeric = 3370000);
    i := i + 1;
    v_res := v_res || jsonb_build_object('n', i, 'chequeo', 'Total pasivos (cuentas por pagar)', 'esperado', '$442.000',
      'obtenido', app.cop((v_rep #>> '{balance,pasivos}')::numeric), 'ok', (v_rep #>> '{balance,pasivos}')::numeric = 442000);
    i := i + 1;
    v_res := v_res || jsonb_build_object('n', i, 'chequeo', 'Activos − Pasivos = patrimonio inicial + utilidad neta',
      'esperado', app.cop((v_rep #>> '{cuadre,patrimonio_inicial}')::numeric) || ' + ' || app.cop((v_rep #>> '{cuadre,utilidad_neta}')::numeric)
                  || ' = ' || app.cop((v_rep #>> '{cuadre,esperado}')::numeric),
      'obtenido', app.cop((v_rep #>> '{balance,activos}')::numeric) || ' − ' || app.cop((v_rep #>> '{balance,pasivos}')::numeric)
                  || ' = ' || app.cop((v_rep #>> '{cuadre,patrimonio_final}')::numeric),
      'ok', (v_rep #>> '{cuadre,diferencia}')::numeric = 0 and (v_rep #>> '{cuadre,patrimonio_final}')::numeric = 2928000
            and (v_rep #>> '{apertura,patrimonio}')::numeric = 2850000);

    -- E. Descuento a cliente y deuda incobrable (migración 12): bajan la cartera y son gasto
    perform public.registrar_ajuste_cartera(v_cc, 20000, 'descuento', '2026-11-21', 'Cliente frecuente');
    perform public.registrar_ajuste_cartera((select id from public.cuentas_cobrar where inicial and cliente_nombre = 'Laura Gómez'),
                                            50000, 'incobrable', '2026-11-22', 'No se pudo cobrar');
    v_rep := public.reporte_ejercicio('2026-11-01', '2026-11-30');
    i := i + 1;
    v_res := v_res || jsonb_build_object('n', i, 'chequeo', 'Descuento $20.000 + incobrable $50.000: gastos y utilidad',
      'esperado', 'Gastos $500.000 · utilidad $8.000',
      'obtenido', 'Gastos ' || app.cop((v_rep #>> '{resultados,gastos}')::numeric) || ' · utilidad ' || app.cop((v_rep #>> '{resultados,utilidad_neta}')::numeric),
      'ok', (v_rep #>> '{resultados,gastos}')::numeric = 500000 and (v_rep #>> '{resultados,utilidad_neta}')::numeric = 8000);
    i := i + 1;
    v_res := v_res || jsonb_build_object('n', i, 'chequeo', 'Después de los ajustes: cartera, caja y cuadre',
      'esperado', 'Cartera $209.000 · dinero $1.700.000 · $2.850.000 + $8.000 = $2.858.000',
      'obtenido', 'Cartera ' || app.cop((v_rep #>> '{balance,cartera}')::numeric) || ' · dinero ' || app.cop((v_rep #>> '{balance,caja}')::numeric)
                  || ' · ' || app.cop((v_rep #>> '{balance,activos}')::numeric) || ' − ' || app.cop((v_rep #>> '{balance,pasivos}')::numeric)
                  || ' = ' || app.cop((v_rep #>> '{cuadre,patrimonio_final}')::numeric),
      'ok', (v_rep #>> '{balance,cartera}')::numeric = 209000 and (v_rep #>> '{balance,caja}')::numeric = 1700000
            and (v_rep #>> '{cuadre,diferencia}')::numeric = 0 and (v_rep #>> '{cuadre,patrimonio_final}')::numeric = 2858000);
    i := i + 1;
    v_res := v_res || jsonb_build_object('n', i, 'chequeo', 'Inventario = kardex (valor y cantidad de cada producto)',
      'esperado', 'Diferencia $0 · 0 productos descuadrados',
      'obtenido', 'Diferencia ' || app.cop((v_rep #>> '{cuadre,inventario_diferencia}')::numeric) || ' · ' || (v_rep #>> '{cuadre,productos_descuadrados}') || ' productos descuadrados',
      'ok', (v_rep #>> '{cuadre,inventario_diferencia}')::numeric = 0 and (v_rep #>> '{cuadre,productos_descuadrados}')::int = 0);

    -- F. Un usuario de la app no puede cambiar a mano lo que descuadra (como lo haría desde la API)
    v_msg := '';
    perform set_config('role', 'authenticated', true);
    begin update public.cuentas_cobrar set valor_total = 1 where id = v_cc; v_msg := v_msg || 'cambió valor de cartera · ';
    exception when insufficient_privilege then null; end;
    delete from public.cuentas_cobrar where id = v_cc;
    if found then v_msg := v_msg || 'borró cuenta de cartera · '; end if;
    update public.ventas set fecha = '2026-11-30' where id = v_v2;
    if found then v_msg := v_msg || 'cambió una venta · '; end if;
    delete from public.ventas where id = v_v2;
    if found then v_msg := v_msg || 'borró una venta sin anularla · '; end if;
    update public.salidas set valor = 1 where tipo <> 'prestamo';
    if found then v_msg := v_msg || 'cambió un gasto · '; end if;
    begin insert into public.movimientos_caja (cuenta_id, tipo, categoria, concepto, valor) values (c_caja, 'ingreso', 'x', 'x', 1);
      v_msg := v_msg || 'creó otro ingreso · ';
    exception when insufficient_privilege then null; end;
    begin insert into public.movimientos_dinero (fecha, cuenta_id, tipo, origen, valor, concepto) values ('2026-11-30', c_caja, 'ingreso', 'manual', 1, 'x');
      v_msg := v_msg || 'escribió en movimientos de dinero · ';
    exception when insufficient_privilege then null; end;
    begin update public.productos set valor_inventario = 1; if found then v_msg := v_msg || 'cambió el inventario · '; end if;
    exception when insufficient_privilege then null; end;
    perform set_config('role', 'postgres', true);
    i := i + 1;
    v_res := v_res || jsonb_build_object('n', i, 'chequeo', 'Cambios a mano bloqueados (cartera, ventas, gastos, dinero, inventario)',
      'esperado', 'Todos rechazados', 'obtenido', coalesce(nullif(v_msg, ''), 'Todos rechazados'), 'ok', v_msg = '');

    if p_deshacer then raise exception using errcode = 'P0099', message = 'deshacer'; end if;
  exception when sqlstate 'P0099' then
    null;  -- se deshicieron los datos de prueba; v_res conserva los resultados
  end;

  return query
    select (x ->> 'n')::int, x ->> 'chequeo', x ->> 'esperado', x ->> 'obtenido',
           case when (x ->> 'ok')::boolean then '✅' else '❌' end
      from jsonb_array_elements(v_res) x order by 1;
end $$;

select * from pg_temp.probar_flujo();
