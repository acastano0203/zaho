-- =====================================================================
--  ZAHO · Migración 14 · Corregir el dinero inicial (solo administrador)
--   Después de cargar los saldos iniciales, el administrador puede corregir
--   el saldo inicial de Caja, Nequi o Bancolombia sin descuadrar nada:
--   · se actualiza el movimiento "Saldo inicial" de la cuenta en el libro de dinero
--   · el patrimonio inicial (apertura) se ajusta en la misma diferencia
--   · no se permite si con el nuevo valor la cuenta quedaría en negativo en algún momento
--   · cada cambio queda registrado en ajustes_saldo_inicial (quién, cuándo, antes, después, motivo)
--
--  Ejecutar en Supabase → SQL Editor → Run (después de la 13). Se puede volver a ejecutar.
-- =====================================================================

-- ¿El usuario conectado es administrador (rol con acceso total)?
create or replace function app.es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.perfiles pf join public.roles r on r.id = pf.rol_id
     where pf.id = auth.uid() and pf.activo and r.es_admin
  )
$$;

-- Historial de correcciones del dinero inicial
create table if not exists public.ajustes_saldo_inicial (
  id          bigint generated always as identity primary key,
  cuenta_id   uuid not null references public.cuentas_dinero (id) on delete restrict,
  anterior    numeric(14,2) not null,
  nuevo       numeric(14,2) not null,
  motivo      text not null,
  created_by  uuid references public.perfiles (id) default auth.uid(),
  created_at  timestamptz not null default now()
);
comment on table public.ajustes_saldo_inicial is 'Correcciones del saldo inicial de las cuentas de dinero hechas por el administrador después de la apertura';
alter table public.ajustes_saldo_inicial enable row level security;
drop policy if exists ajustes_saldo_inicial_select on public.ajustes_saldo_inicial;
create policy ajustes_saldo_inicial_select on public.ajustes_saldo_inicial for select to authenticated using (app.es_miembro());
revoke insert, update, delete on public.ajustes_saldo_inicial from authenticated, anon;

/*
  ajustar_saldos_iniciales(p) — solo administrador, después de cargar los saldos iniciales
  p = { "motivo": "Se contó mal la caja", "cuentas": [{"cuenta_id": uuid, "valor": 80000}, …] }
  Devuelve el patrimonio inicial corregido.
*/
create or replace function public.ajustar_saldos_iniciales(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_ap public.apertura%rowtype;
  x jsonb; c public.cuentas_dinero%rowtype;
  v_motivo text := nullif(trim(coalesce(p ->> 'motivo', '')), '');
  v_nuevo numeric; v_anterior numeric; v_min numeric; v_delta numeric := 0; v_cambios int := 0;
begin
  if not app.es_admin() then
    raise exception 'Solo el administrador puede cambiar los saldos iniciales' using errcode = '42501';
  end if;
  select * into v_ap from public.apertura for update;
  if v_ap.fecha is null then raise exception 'Los saldos iniciales aún no se han cargado'; end if;
  if v_motivo is null then raise exception 'Escribe el motivo del cambio'; end if;

  for x in select * from jsonb_array_elements(coalesce(p -> 'cuentas', '[]')) loop
    select * into c from public.cuentas_dinero where id = (x ->> 'cuenta_id')::uuid and activa for update;
    if not found then raise exception 'Cuenta de dinero no encontrada'; end if;
    v_nuevo := round(coalesce((x ->> 'valor')::numeric, -1));
    if v_nuevo < 0 then raise exception 'El saldo inicial de % no puede ser negativo', c.nombre; end if;
    select coalesce(sum(valor), 0) into v_anterior from public.movimientos_dinero where cuenta_id = c.id and origen = 'inicial';
    continue when v_nuevo = v_anterior;

    -- Movimiento de saldo inicial: se cambia, se crea o se quita
    if v_nuevo = 0 then
      delete from public.movimientos_dinero where cuenta_id = c.id and origen = 'inicial';
    elsif v_anterior = 0 then
      insert into public.movimientos_dinero (fecha, cuenta_id, tipo, origen, valor, concepto)
      values (v_ap.fecha, c.id, 'ingreso', 'inicial', v_nuevo, 'Saldo inicial · ' || c.nombre);
    else
      update public.movimientos_dinero set valor = v_nuevo where cuenta_id = c.id and origen = 'inicial';
    end if;
    update public.cuentas_dinero set saldo_inicial = v_nuevo, fecha_inicial = coalesce(fecha_inicial, v_ap.fecha) where id = c.id;

    -- La cuenta no puede quedar en negativo en ningún momento de su historia
    select min(saldo) into v_min from (
      select sum(case when m.tipo = 'ingreso' then m.valor else -m.valor end)
               over (order by m.fecha, case when m.origen = 'inicial' then 0 else 1 end, m.id) as saldo
        from public.movimientos_dinero m where m.cuenta_id = c.id
    ) s;
    if coalesce(v_min, 0) < 0 then
      raise exception 'Con un saldo inicial de % en %, la cuenta quedaría en negativo (%). Revisa el valor.',
        app.cop(v_nuevo), c.nombre, app.cop(v_min);
    end if;

    insert into public.ajustes_saldo_inicial (cuenta_id, anterior, nuevo, motivo) values (c.id, v_anterior, v_nuevo, v_motivo);
    v_delta := v_delta + (v_nuevo - v_anterior);
    v_cambios := v_cambios + 1;
  end loop;

  if v_cambios = 0 then raise exception 'No cambiaste ningún saldo'; end if;
  update public.apertura set patrimonio = patrimonio + v_delta where fecha = v_ap.fecha;
  return jsonb_build_object('cambios', v_cambios, 'diferencia', v_delta, 'patrimonio', v_ap.patrimonio + v_delta);
end $$;

revoke all on function public.ajustar_saldos_iniciales(jsonb) from public, anon;
grant execute on function public.ajustar_saldos_iniciales(jsonb) to authenticated;
revoke all on function app.es_admin() from public, anon;
grant execute on function app.es_admin() to authenticated;
