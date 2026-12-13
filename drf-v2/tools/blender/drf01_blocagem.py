"""DRF-01 — Fase 5, etapa 1: blocagem paramétrica do show car 2026 (Blender 5.2 headless).

Uso:
  blender.sh --background --python drf01_blocagem.py -- \
      --output C:/Users/davir/drf-ia3d/drf01/fase5/drf01-blocagem.glb \
      --report C:/Users/davir/drf-ia3d/drf01/fase5/drf01-blocagem.json \
      --sheet  C:/Users/davir/drf-ia3d/drf01/fase5/prancha-etapa1.png \
      --round  R3

Sistema de coordenadas:
  - Blender (Z-up): origem (0, 0, 0) no chao, centro entre eixos; frente para +X; esquerda para +Y; cima para +Z.
  - GLB / Three.js (export_yup=True): origem (0, 0, 0) no chao, centro entre eixos; frente para +X; cima para +Y;
    direita para +Z (esquerda -Z).

Referencias de medidas (M16-REFERENCIAS.md §1.1 / 2026):
  - Comprimento total: 5.60 m (+2.96 m frente a -2.64 m traseira)
  - Largura total:     1.90 m (Y em [-0.95, +0.95])
  - Entre-eixos:       3.40 m (eixo dianteiro X=+1.70 m, traseiro X=-1.70 m)
  - Rodas (externo):   0.71 m (aro 18", pneu dianteiro 0.28 m, traseiro 0.375 m)
  - Altura total:      ~0.99 m (camera T no topo do roll hoop)
  - Orcamento:         <= 60.000 triangulos (show car)
"""
import argparse
import hashlib
import json
import math
import os
import shutil
import sys
import tempfile

sys.dont_write_bytecode = True

import bmesh  # noqa: E402
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

# ---------------------------------------------------------------------------
# Parametros dimensionais principais (metros)
# ---------------------------------------------------------------------------
TARGET_LENGTH = 5.600
TARGET_WIDTH = 1.900
TARGET_WHEELBASE = 3.400
TARGET_WHEEL_D = 0.710
TARGET_HEIGHT = 0.990

X_FRONT_AXLE = TARGET_WHEELBASE * 0.5   # +1.700
X_REAR_AXLE = -TARGET_WHEELBASE * 0.5   # -1.700
X_FRONT_TIP = 2.960                     # overhang dianteiro 1.260 m
X_REAR_TIP = -2.640                     # overhang traseiro  0.940 m (total = 5.600 m)

WHEEL_R = TARGET_WHEEL_D * 0.5          # 0.355 m
RIM_R = 0.2286                          # aro 18" = 0.4572 m / 2
TYRE_W_FRONT = 0.280                    # 2026: 305 - 25 mm
TYRE_W_REAR = 0.375                     # 2026: 405 - 30 mm
WHEEL_CY_FRONT = TARGET_WIDTH * 0.5 - TYRE_W_FRONT * 0.5  # 0.810
WHEEL_CY_REAR = TARGET_WIDTH * 0.5 - TYRE_W_REAR * 0.5    # 0.7625

MAX_TRIANGLES = 60000

REF_S1234_DEFAULT = r"C:\Users\davir\drf-ia3d\drf01\drf01-34\drf01-34-s1234-flux.png"
REF_S77_DEFAULT = r"C:\Users\davir\drf-ia3d\drf01\drf01-34\drf01-34-s77-flux.png"


# ---------------------------------------------------------------------------
# Utilitarios de cena e materiais
# ---------------------------------------------------------------------------
def cli_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser(description="DRF-01 Etapa 1 blocagem parametrica")
    p.add_argument("--output", required=True, help="Caminho do GLB de saida")
    p.add_argument("--report", help="Caminho do JSON de metricas")
    p.add_argument("--sheet", help="Caminho da prancha PNG comparativa")
    p.add_argument("--round", dest="round_tag", default="R3", help="Rotulo da rodada (ex: R3)")
    p.add_argument("--ref-s1234", default=REF_S1234_DEFAULT)
    p.add_argument("--ref-s77", default=REF_S77_DEFAULT)
    p.add_argument("--tile-w", type=int, default=800)
    p.add_argument("--tile-h", type=int, default=600)
    return p.parse_args(argv)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_material(name, rgba, metallic=0.0, roughness=0.55, emission=None):
    mat = bpy.data.materials.new(name)
    if mat.node_tree is None:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = emission[0]
        bsdf.inputs["Emission Strength"].default_value = emission[1]
    return mat


def create_materials():
    """Material cinza de blocagem/engenharia + tons escuros de leitura + faixa provisoria."""
    return {
        "body": make_material("mat_body_grey", (0.38, 0.40, 0.43, 1.0), metallic=0.10, roughness=0.40),
        "body_dark": make_material("mat_carbon_grey", (0.14, 0.15, 0.17, 1.0), metallic=0.08, roughness=0.46),
        "tyre": make_material("mat_tyre_rubber", (0.055, 0.055, 0.062, 1.0), metallic=0.0, roughness=0.84),
        "rim": make_material("mat_rim_metal", (0.20, 0.21, 0.24, 1.0), metallic=0.70, roughness=0.32),
        "susp": make_material("mat_susp_dark", (0.11, 0.12, 0.14, 1.0), metallic=0.30, roughness=0.42),
        "stripe_red": make_material("mat_stripe_red", (0.72, 0.07, 0.10, 1.0), metallic=0.05, roughness=0.36),
        "stripe_white": make_material("mat_stripe_white", (0.86, 0.87, 0.86, 1.0), metallic=0.02, roughness=0.40),
        "cavity": make_material("mat_intake_cavity", (0.022, 0.022, 0.028, 1.0), metallic=0.0, roughness=0.92),
        "ers_led": make_material("mat_ers_indicator", (0.15, 0.78, 0.25, 1.0), roughness=0.3,
                                 emission=((0.15, 0.85, 0.28, 1.0), 1.5)),
    }


def link_mesh_object(name, bm, mats, sharp_deg=35.0, smooth=True):
    """Converte bmesh em Object Blender, aplicando suavizacao, UV box simples e recalculo de normais."""
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])

    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (co.x * 0.25 + 0.5, co.y * 0.25 + 0.5)
            elif ay >= ax:
                loop[uv_layer].uv = (co.x * 0.25 + 0.5, co.z * 0.5)
            else:
                loop[uv_layer].uv = (co.y * 0.5 + 0.5, co.z * 0.5)

    for f in bm.faces:
        f.smooth = smooth
    if sharp_deg is not None and smooth:
        limit = math.radians(sharp_deg)
        for e in bm.edges:
            if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > limit:
                e.smooth = False

    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    if isinstance(mats, (list, tuple)):
        for m in mats:
            me.materials.append(m)
    else:
        me.materials.append(mats)

    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    return obj


# ---------------------------------------------------------------------------
# Primitivas de loft, spline e extrusao paramétricas
# ---------------------------------------------------------------------------
def catmull_rom_resample(rows, subdivisions=2):
    """Interpola suavemente listas de tuplas numericas (estacoes de loft) via Catmull-Rom."""
    if subdivisions <= 1 or len(rows) < 2:
        return [tuple(r) for r in rows]
    arr = [np.array(r, dtype=np.float64) for r in rows]
    n = len(arr)
    out = []
    for i in range(n - 1):
        p0 = arr[max(0, i - 1)]
        p1 = arr[i]
        p2 = arr[i + 1]
        p3 = arr[min(n - 1, i + 2)]
        steps = subdivisions if i < n - 2 else subdivisions + 1
        for k in range(steps):
            t = k / subdivisions
            t2 = t * t
            t3 = t2 * t
            val = 0.5 * (
                (2.0 * p1)
                + (-p0 + p2) * t
                + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
                + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
            )
            out.append(tuple(val.tolist()))
    return out


def superellipse_ring(x, cy, cz, ry, rz, power=2.4, n_pts=28, top_flat=0.0, bottom_flat=0.0):
    """Anel de secao transversal no plano YZ em uma estacao X."""
    pts = []
    for i in range(n_pts):
        ang = 2.0 * math.pi * i / n_pts
        ca = math.cos(ang)
        sa = math.sin(ang)
        sy = math.copysign(abs(ca) ** (2.0 / power), ca)
        sz = math.copysign(abs(sa) ** (2.0 / power), sa)
        if sa > 0 and top_flat > 0:
            sz = min(sz, 1.0 - top_flat * (1.0 - abs(ca)))
        if sa < 0 and bottom_flat > 0:
            sz = max(sz, -1.0 + bottom_flat * (1.0 - abs(ca)))
        pts.append(Vector((x, cy + sy * ry, cz + sz * rz)))
    return pts


def add_loft(bm, rings, cap_start=True, cap_end=True, mat_idx=0, closed_ring=True):
    """Liga uma lista de aneis (mesmo numero de pontos) em uma malha fechada."""
    vert_rings = [[bm.verts.new(p) for p in ring] for ring in rings]
    n = len(vert_rings[0])
    for r0, r1 in zip(vert_rings[:-1], vert_rings[1:]):
        count = n if closed_ring else n - 1
        for i in range(count):
            j = (i + 1) % n
            try:
                f = bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
                f.material_index = mat_idx
            except ValueError:
                pass
    if cap_start and closed_ring and len(vert_rings[0]) >= 3:
        try:
            f = bm.faces.new(list(reversed(vert_rings[0])))
            f.material_index = mat_idx
        except ValueError:
            pass
    if cap_end and closed_ring and len(vert_rings[-1]) >= 3:
        try:
            f = bm.faces.new(vert_rings[-1])
            f.material_index = mat_idx
        except ValueError:
            pass
    return vert_rings


def add_tube(bm, points, radius_a, radius_b=None, n_seg=14, cap=True, mat_idx=0, up_hint=Vector((0, 0, 1))):
    """Cria um tubo (circular ou eliptico) ao longo de uma polilinha 3D."""
    if radius_b is None:
        radius_b = radius_a
    rings = []
    pts = [Vector(p) for p in points]
    for idx, p in enumerate(pts):
        if idx == 0:
            tangent = (pts[1] - pts[0]).normalized()
        elif idx == len(pts) - 1:
            tangent = (pts[-1] - pts[-2]).normalized()
        else:
            tangent = (pts[idx + 1] - pts[idx - 1]).normalized()
        hint = up_hint if abs(tangent.dot(up_hint)) < 0.92 else Vector((1, 0, 0))
        side = tangent.cross(hint).normalized()
        up = side.cross(tangent).normalized()
        ra = radius_a[idx] if isinstance(radius_a, (list, tuple)) else radius_a
        rb = radius_b[idx] if isinstance(radius_b, (list, tuple)) else radius_b
        ring = []
        for k in range(n_seg):
            ang = 2.0 * math.pi * k / n_seg
            ring.append(p + side * (math.cos(ang) * ra) + up * (math.sin(ang) * rb))
        rings.append(ring)
    return add_loft(bm, rings, cap_start=cap, cap_end=cap, mat_idx=mat_idx)


def airfoil_points(chord, thickness, camber=0.06, n_side=10):
    """Perfil aerodinamico 2D fechado (u ao longo da corda [0..1] da frente para tras, w espessura)."""
    pts_top = []
    pts_bot = []
    for i in range(n_side + 1):
        beta = math.pi * i / n_side
        u = 0.5 * (1.0 - math.cos(beta))
        yt = 5.0 * thickness * (
            0.2969 * math.sqrt(max(u, 1e-6)) - 0.1260 * u - 0.3516 * u**2 + 0.2843 * u**3 - 0.1015 * u**4
        )
        yc = camber * 4.0 * u * (1.0 - u)
        pts_top.append((u * chord, yc * chord + yt * chord))
        pts_bot.append((u * chord, yc * chord - yt * chord))
    return pts_top + list(reversed(pts_bot[1:-1]))


def add_wing_element(bm, y_stations, x_le_fn, z_le_fn, chord_fn, aoa_deg_fn, thickness=0.11, camber=-0.05,
                     n_side=9, mat_idx=0):
    """Gera um elemento de asa (perfil aerodinamico varrido ao longo de Y)."""
    rings = []
    for y in y_stations:
        x_le = x_le_fn(y)
        z_le = z_le_fn(y)
        chord = chord_fn(y)
        aoa = math.radians(aoa_deg_fn(y))
        ca, sa = math.cos(aoa), math.sin(aoa)
        profile = airfoil_points(chord, thickness, camber=camber, n_side=n_side)
        ring = []
        for u, w in profile:
            dx = -u * ca - w * sa
            dz = u * sa + w * ca
            ring.append(Vector((x_le + dx, y, z_le + dz)))
        rings.append(ring)
    return add_loft(bm, rings, cap_start=True, cap_end=True, mat_idx=mat_idx)


def add_box(bm, center, size, mat_idx=0, rot_euler=None):
    mat = Matrix.Translation(center)
    if rot_euler is not None:
        mat = mat @ rot_euler.to_matrix().to_4x4()
    mat = mat @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    verts = set(res["verts"])
    for f in bm.faces:
        if all(v in verts for v in f.verts):
            f.material_index = mat_idx


def add_extruded_plate_y(bm, xz_poly, y_center, thickness, mat_idx=0):
    """Extruda um poligono 2D no plano XZ ao longo de Y."""
    half = thickness * 0.5
    r0 = [Vector((x, y_center - half, z)) for (x, z) in xz_poly]
    r1 = [Vector((x, y_center + half, z)) for (x, z) in xz_poly]
    return add_loft(bm, [r0, r1], cap_start=True, cap_end=True, mat_idx=mat_idx)


def add_extruded_plate_z(bm, xy_poly, z_bot, z_top, mat_idx=0):
    """Extruda um poligono 2D no plano XY ao longo de Z."""
    r0 = [Vector((x, y, z_bot)) for (x, y) in xy_poly]
    r1 = [Vector((x, y, z_top)) for (x, y) in xy_poly]
    return add_loft(bm, [r0, r1], cap_start=True, cap_end=True, mat_idx=mat_idx)


def mirror_bmesh_y(bm):
    """Espelha toda a geometria existente no bmesh para o lado -Y (mantendo +Y)."""
    src_verts = bm.verts[:]
    src_faces = bm.faces[:]
    vmap = {v: bm.verts.new(Vector((v.co.x, -v.co.y, v.co.z))) for v in src_verts}
    for f in src_faces:
        try:
            nf = bm.faces.new([vmap[v] for v in reversed(f.verts)])
            nf.material_index = f.material_index
        except ValueError:
            pass


# ---------------------------------------------------------------------------
# Curvas-mestre compartilhadas (para continuidade entre carroceria e faixa)
# ---------------------------------------------------------------------------
NOSE_STATIONS_CTRL = [
    # (x, half_width, z_bottom, z_top, power)
    (2.85, 0.052, 0.140, 0.188, 2.2),
    (2.74, 0.095, 0.132, 0.228, 2.4),
    (2.50, 0.118, 0.130, 0.285, 2.6),
    (2.15, 0.145, 0.134, 0.365, 2.9),
    (1.75, 0.172, 0.138, 0.452, 3.1),
    (1.35, 0.198, 0.128, 0.522, 3.3),
    (0.95, 0.228, 0.105, 0.568, 3.4),
    (0.56, 0.256, 0.082, 0.598, 3.5),
]

# Sidepod continuo sem degraus sobrepostos:
# Borda frontal do labio superior (X=+0.42) em overbite fino -> entrada funda em X=+0.28 -> undercut longo s1234
SIDEPOD_STATIONS_CTRL = [
    # (x, y_in, y_shoulder, y_lower, z_bot, z_undercut, z_shoulder, z_top_in)
    (0.42, 0.255, 0.655, 0.625, 0.445, 0.452, 0.482, 0.496),  # ponta fina do labio superior (s77)
    (0.32, 0.260, 0.708, 0.420, 0.185, 0.355, 0.498, 0.514),  # recuo sob o labio abrindo a boca
    (0.14, 0.266, 0.740, 0.382, 0.095, 0.305, 0.506, 0.522),  # ombro cheio + undercut profundo (s1234)
    (-0.18, 0.266, 0.742, 0.395, 0.090, 0.285, 0.498, 0.516),
    (-0.56, 0.252, 0.705, 0.435, 0.092, 0.258, 0.462, 0.492),  # inicio do downwash suave
    (-0.98, 0.222, 0.610, 0.425, 0.098, 0.222, 0.392, 0.438),
    (-1.42, 0.172, 0.455, 0.342, 0.115, 0.198, 0.318, 0.365),  # estreitamento coke-bottle
    (-1.80, 0.118, 0.282, 0.225, 0.145, 0.196, 0.268, 0.300),
    (-2.06, 0.075, 0.155, 0.130, 0.180, 0.210, 0.245, 0.265),
]


# ---------------------------------------------------------------------------
# Construcao das pecas do DRF-01
# ---------------------------------------------------------------------------
def build_nose(mats):
    """Bico baixo e estreito (D5 limpo/engenharia + s1234/s77), suavizado por spline."""
    bm = bmesh.new()
    stations = catmull_rom_resample(NOSE_STATIONS_CTRL, subdivisions=2)
    rings = []
    for x, hw, zb, zt, pw in stations:
        cz = 0.5 * (zb + zt)
        rz = 0.5 * (zt - zb)
        rings.append(superellipse_ring(x, 0.0, cz, hw, rz, power=max(2.0, pw), n_pts=28,
                                       top_flat=0.07, bottom_flat=0.14))
    add_loft(bm, rings, cap_start=True, cap_end=True, mat_idx=0)

    # Abertura frontal discreta de refrigeracao na ponta do bico
    add_box(bm, Vector((2.845, 0.0, 0.162)), (0.025, 0.056, 0.020), mat_idx=1)

    return link_mesh_object("nose", bm, [mats["body"], mats["cavity"]], sharp_deg=42.0)


def build_monocoque(mats):
    """Celula de sobrevivencia / monocoque com abertura real do cockpit, banco e headrest."""
    bm = bmesh.new()

    lower_ctrl = [
        (0.58, 0.256, 0.080, 0.360),
        (0.28, 0.270, 0.052, 0.345),
        (-0.02, 0.280, 0.046, 0.340),
        (-0.32, 0.278, 0.048, 0.360),
        (-0.56, 0.270, 0.052, 0.445),
    ]
    lower_stations = catmull_rom_resample(lower_ctrl, subdivisions=2)
    rings_low = [
        superellipse_ring(x, 0.0, 0.5 * (zb + zt), hw, 0.5 * (zt - zb), power=3.6, n_pts=24, bottom_flat=0.18)
        for x, hw, zb, zt in lower_stations
    ]
    add_loft(bm, rings_low, cap_start=True, cap_end=True, mat_idx=0)

    side_ctrl = [
        (0.58, 0.000, 0.256, 0.33, 0.598),
        (0.45, 0.135, 0.265, 0.33, 0.594),
        (0.26, 0.192, 0.275, 0.32, 0.580),
        (0.04, 0.206, 0.282, 0.32, 0.570),
        (-0.16, 0.198, 0.280, 0.32, 0.585),
        (-0.32, 0.165, 0.278, 0.33, 0.620),
        (-0.44, 0.000, 0.274, 0.36, 0.650),
    ]
    side_stations = catmull_rom_resample(side_ctrl, subdivisions=2)
    for sign in (1.0, -1.0):
        wall_rings = []
        for x, yin, yout, zb, zt in side_stations:
            yin = max(0.0, yin)
            ym = 0.5 * (yin + yout)
            hy = max(0.024, 0.5 * (yout - yin))
            wall_rings.append(superellipse_ring(x, sign * ym, 0.5 * (zb + zt), hy, 0.5 * (zt - zb),
                                                power=2.8, n_pts=16))
        add_loft(bm, wall_rings, cap_start=True, cap_end=True, mat_idx=0)

    # Interior escuro do cockpit: banco inclinado + headrest + volante
    seat_pts = [
        (0.20, 0.165, 0.13, 0.17),
        (-0.06, 0.172, 0.17, 0.27),
        (-0.28, 0.165, 0.31, 0.54),
    ]
    seat_rings = [superellipse_ring(x, 0.0, 0.5 * (zb + zt), hw, 0.5 * (zt - zb), power=2.6, n_pts=14)
                  for x, hw, zb, zt in seat_pts]
    add_loft(bm, seat_rings, cap_start=True, cap_end=True, mat_idx=1)

    hr_rings = [
        superellipse_ring(-0.24, 0.0, 0.545, 0.155, 0.065, power=2.8, n_pts=14),
        superellipse_ring(-0.36, 0.0, 0.575, 0.145, 0.070, power=2.8, n_pts=14),
    ]
    add_loft(bm, hr_rings, cap_start=True, cap_end=True, mat_idx=1)

    add_box(bm, Vector((0.30, 0.0, 0.455)), (0.038, 0.245, 0.125), mat_idx=1)
    add_tube(bm, [Vector((0.32, 0.0, 0.455)), Vector((0.50, 0.0, 0.445))], 0.017, n_seg=8, mat_idx=1)

    return link_mesh_object("monocoque", bm, [mats["body"], mats["body_dark"]], sharp_deg=38.0)


def build_engine_cover(mats):
    """Cobertura do motor fluida (s1234) + airbox chanfrado + barbatana dorsal discreta + camera T + espelhos ERS."""
    bm = bmesh.new()

    # Carena do motor integrada tangencialmente atras do cockpit
    cover_ctrl = [
        (-0.32, 0.276, 0.120, 0.38, 0.895),
        (-0.39, 0.280, 0.138, 0.34, 0.922),
        (-0.62, 0.274, 0.130, 0.28, 0.875),
        (-0.94, 0.250, 0.106, 0.23, 0.780),
        (-1.30, 0.208, 0.080, 0.20, 0.658),
        (-1.68, 0.156, 0.056, 0.20, 0.525),
        (-2.00, 0.100, 0.038, 0.22, 0.402),
        (-2.24, 0.058, 0.024, 0.245, 0.328),
    ]
    cover_stations = catmull_rom_resample(cover_ctrl, subdivisions=2)
    rings = []
    n_pts = 24
    for x, wb, wt, zb, zt in cover_stations:
        ring = []
        for i in range(n_pts):
            ang = 2.0 * math.pi * i / n_pts
            ca = math.cos(ang)
            sa = math.sin(ang)
            t_h = 0.5 * (sa + 1.0)
            w = wb * (1.0 - t_h) + wt * t_h
            sy = math.copysign(abs(ca) ** 0.82, ca)
            sz = math.copysign(abs(sa) ** 0.88, sa)
            ring.append(Vector((x, sy * w, 0.5 * (zb + zt) + sz * 0.5 * (zt - zb))))
        rings.append(ring)
    add_loft(bm, rings, cap_start=True, cap_end=True, mat_idx=0)

    # Boca chanfrada do airbox + cavidade profunda
    lip_rings = [
        superellipse_ring(-0.305, 0.0, 0.785, 0.098, 0.096, power=2.3, n_pts=20),
        superellipse_ring(-0.335, 0.0, 0.785, 0.112, 0.108, power=2.3, n_pts=20),
        superellipse_ring(-0.385, 0.0, 0.785, 0.118, 0.112, power=2.3, n_pts=20),
    ]
    add_loft(bm, lip_rings, cap_start=False, cap_end=True, mat_idx=0)

    intake_rings = [
        superellipse_ring(-0.302, 0.0, 0.785, 0.086, 0.084, power=2.3, n_pts=20),
        superellipse_ring(-0.430, 0.0, 0.785, 0.068, 0.068, power=2.3, n_pts=20),
    ]
    add_loft(bm, intake_rings, cap_start=True, cap_end=True, mat_idx=2)

    # Barbatana dorsal (shark fin) discreta e fluida seguindo a linha da s1234
    fin_poly = [
        (-0.58, 0.862),
        (-1.05, 0.805),
        (-1.66, 0.705),
        (-1.80, 0.515),
        (-1.26, 0.630),
        (-0.66, 0.770),
    ]
    add_extruded_plate_y(bm, fin_poly, 0.0, 0.014, mat_idx=0)

    # Camera T no topo do roll hoop (topo exato em Z = 0.990 m)
    add_box(bm, Vector((-0.42, 0.0, 0.946)), (0.064, 0.026, 0.052), mat_idx=1)
    add_box(bm, Vector((-0.42, 0.0, 0.980)), (0.068, 0.240, 0.020), mat_idx=1)

    # Estrutura traseira de impacto (rear crash structure)
    crash_rings = [
        superellipse_ring(-2.15, 0.0, 0.285, 0.068, 0.056, power=3.0, n_pts=14),
        superellipse_ring(-2.46, 0.0, 0.280, 0.044, 0.048, power=3.0, n_pts=14),
    ]
    add_loft(bm, crash_rings, cap_start=True, cap_end=True, mat_idx=1)

    # Espelhos laterais aerodinamicos com luz lateral de seguranca ERS (2026 C3.7.5)
    for sign in (1.0, -1.0):
        add_tube(bm, [
            Vector((0.36, sign * 0.265, 0.545)),
            Vector((0.36, sign * 0.440, 0.568)),
            Vector((0.35, sign * 0.545, 0.578)),
        ], 0.010, 0.005, n_seg=8, mat_idx=1)
        add_tube(bm, [
            Vector((0.33, sign * 0.545, 0.568)),
            Vector((0.31, sign * 0.545, 0.488)),
        ], 0.007, 0.004, n_seg=8, mat_idx=1)
        m_rings = [
            superellipse_ring(0.415, sign * 0.560, 0.580, 0.052, 0.017, power=2.6, n_pts=14),
            superellipse_ring(0.355, sign * 0.565, 0.582, 0.070, 0.025, power=2.8, n_pts=14),
            superellipse_ring(0.295, sign * 0.565, 0.582, 0.064, 0.023, power=2.8, n_pts=14),
        ]
        add_loft(bm, m_rings, cap_start=True, cap_end=True, mat_idx=0)
        add_box(bm, Vector((0.355, sign * 0.634, 0.582)), (0.042, 0.007, 0.009), mat_idx=3)

    return link_mesh_object(
        "engine_cover", bm, [mats["body"], mats["body_dark"], mats["cavity"], mats["ers_led"]], sharp_deg=38.0
    )


def build_sidepods(mats):
    """Sidepods sem degraus: labio superior continuo (s77) + entrada escura + undercut profundo (s1234) + wake boards."""
    bm = bmesh.new()

    sp_stations = catmull_rom_resample(SIDEPOD_STATIONS_CTRL, subdivisions=2)

    rings = []
    for x, yin, ysh, ylo, zbot, zund, zsh, zti in sp_stations:
        pts = [
            Vector((x, yin, zbot)),
            Vector((x, 0.5 * (yin + ylo), zbot)),
            Vector((x, ylo, zbot + 0.012)),
            # Canal concavo pronunciado do undercut (s1234)
            Vector((x, ylo * 0.96 + ysh * 0.04, 0.52 * zbot + 0.48 * zund)),
            Vector((x, ylo * 0.66 + ysh * 0.34, zund)),
            Vector((x, ylo * 0.16 + ysh * 0.84, zund + 0.44 * (zsh - zund))),
            Vector((x, ysh, zund + 0.74 * (zsh - zund))),
            Vector((x, ysh * 0.995, zsh - 0.018)),
            Vector((x, ysh * 0.92, zsh)),
            Vector((x, ysh * 0.75 + yin * 0.25, zsh + 0.010)),
            Vector((x, ysh * 0.50 + yin * 0.50, 0.5 * (zsh + zti) + 0.006)),
            Vector((x, ysh * 0.24 + yin * 0.76, zti)),
            Vector((x, yin, zti)),
            Vector((x, yin, 0.66 * zti + 0.34 * zbot)),
            Vector((x, yin, 0.33 * zti + 0.67 * zbot)),
        ]
        rings.append(pts)
    add_loft(bm, rings, cap_start=True, cap_end=True, mat_idx=0)

    # Boca escura do radiador (alinhada sob o labio superior da s77, preenchendo a entrada limpa)
    inlet_rings = [
        superellipse_ring(0.365, 0.485, 0.422, 0.168, 0.044, power=3.6, n_pts=18),
        superellipse_ring(0.165, 0.475, 0.400, 0.152, 0.042, power=3.6, n_pts=18),
    ]
    add_loft(bm, inlet_rings, cap_start=True, cap_end=True, mat_idx=2)

    # Wake boards 2026 (placas de controle de esteira mais elegantes, sem tampar a entrada do sidepod)
    wb_outer = [
        (0.72, 0.076),
        (0.68, 0.305),
        (0.56, 0.348),
        (0.45, 0.335),
        (0.42, 0.245),
        (0.42, 0.074),
    ]
    add_extruded_plate_y(bm, wb_outer, 0.745, 0.012, mat_idx=1)

    wb_inner = [
        (0.66, 0.076),
        (0.62, 0.265),
        (0.50, 0.285),
        (0.46, 0.074),
    ]
    add_extruded_plate_y(bm, wb_inner, 0.655, 0.010, mat_idx=1)

    mirror_bmesh_y(bm)
    return link_mesh_object("sidepods", bm, [mats["body"], mats["body_dark"], mats["cavity"]], sharp_deg=35.0)


def build_floor(mats):
    """Assoalho 2026 (mais estreito, parcialmente plano, difusor traseiro limpo, altura livre ~40 mm)."""
    bm = bmesh.new()

    floor_ctrl = [
        (0.86, 0.250, 0.042, 0.078),
        (0.72, 0.540, 0.040, 0.074),
        (0.54, 0.745, 0.040, 0.072),
        (0.18, 0.775, 0.042, 0.074),
        (-0.38, 0.775, 0.046, 0.078),
        (-0.88, 0.762, 0.052, 0.082),
        (-1.22, 0.730, 0.056, 0.086),
        (-1.34, 0.540, 0.068, 0.102),
        (-1.68, 0.520, 0.118, 0.150),
        (-2.00, 0.498, 0.178, 0.210),
        (-2.28, 0.462, 0.228, 0.256),
    ]

    rings = []
    for x, hw, zb, zt in floor_ctrl:
        rings.append([
            Vector((x, -hw, zb + 0.008)),
            Vector((x, -hw * 0.85, zb)),
            Vector((x, 0.0, zb)),
            Vector((x, hw * 0.85, zb)),
            Vector((x, hw, zb + 0.008)),
            Vector((x, hw, zt)),
            Vector((x, hw * 0.85, zt + 0.006)),
            Vector((x, 0.0, zt + 0.008)),
            Vector((x, -hw * 0.85, zt + 0.006)),
            Vector((x, -hw, zt)),
        ])
    add_loft(bm, rings, cap_start=True, cap_end=True, mat_idx=0)

    for sign in (1.0, -1.0):
        edge_strip = [
            (0.46, 0.068),
            (0.42, 0.106),
            (-0.78, 0.112),
            (-1.16, 0.096),
            (-1.16, 0.066),
        ]
        add_extruded_plate_y(bm, edge_strip, sign * 0.772, 0.012, mat_idx=0)

        diff_wall = [
            (-1.35, 0.068),
            (-2.26, 0.072),
            (-2.26, 0.252),
            (-1.35, 0.105),
        ]
        add_extruded_plate_y(bm, diff_wall, sign * 0.490, 0.014, mat_idx=0)

    return link_mesh_object("floor", bm, [mats["body_dark"]], sharp_deg=30.0)


def build_halo(mats):
    """Halo estrutural com 3 pontos de fixacao reais (pilar frontal + 2 montagens traseiras)."""
    bm = bmesh.new()

    n_arc = 36
    arc_pts = []
    arc_ra = []
    arc_rb = []
    for i in range(n_arc + 1):
        s = -1.0 + 2.0 * i / n_arc
        a = abs(s)
        x = 0.34 - 0.69 * (a ** 1.55)
        y = math.copysign(0.272 * math.sin(a * math.pi * 0.68), s)
        if a > 0.72:
            t_back = (a - 0.72) / 0.28
            y = math.copysign(0.272 * math.sin(0.72 * math.pi * 0.68) * (1.0 - t_back) + 0.228 * t_back, s)
        if a < 0.55:
            z = 0.775 + 0.012 * math.sin(a / 0.55 * math.pi * 0.5)
        else:
            t_d = (a - 0.55) / 0.45
            z = 0.787 - 0.180 * (t_d ** 1.65)
        arc_pts.append(Vector((x, y, z)))
        arc_ra.append(0.023 - 0.003 * a)
        arc_rb.append(0.029 - 0.004 * a)

    add_tube(bm, arc_pts, arc_ra, arc_rb, n_seg=16, cap=True, mat_idx=0)

    pillar_pts = [
        Vector((0.575, 0.0, 0.562)),
        Vector((0.515, 0.0, 0.632)),
        Vector((0.435, 0.0, 0.712)),
        Vector((0.352, 0.0, 0.768)),
    ]
    add_tube(bm, pillar_pts, [0.024, 0.019, 0.017, 0.020], [0.040, 0.035, 0.031, 0.026],
             n_seg=16, cap=True, mat_idx=0, up_hint=Vector((0, 1, 0)))

    f_rings = [
        superellipse_ring(0.620, 0.0, 0.572, 0.028, 0.018, power=2.6, n_pts=12),
        superellipse_ring(0.560, 0.0, 0.580, 0.036, 0.024, power=2.6, n_pts=12),
        superellipse_ring(0.515, 0.0, 0.575, 0.030, 0.020, power=2.6, n_pts=12),
    ]
    add_loft(bm, f_rings, cap_start=True, cap_end=True, mat_idx=0)

    for sign in (1.0, -1.0):
        r_rings = [
            superellipse_ring(-0.305, sign * 0.228, 0.608, 0.028, 0.024, power=2.6, n_pts=12),
            superellipse_ring(-0.350, sign * 0.228, 0.606, 0.032, 0.026, power=2.6, n_pts=12),
            superellipse_ring(-0.405, sign * 0.226, 0.602, 0.024, 0.020, power=2.6, n_pts=12),
        ]
        add_loft(bm, r_rings, cap_start=True, cap_end=True, mat_idx=0)

    return link_mesh_object("halo", bm, [mats["body_dark"]], sharp_deg=45.0)


def build_front_wing(mats):
    """Asa dianteira 2026: 3 elementos com curvatura C-infinito no centro, largura 1.80 m, endplates curvos."""
    bm = bmesh.new()

    y_main = np.linspace(-0.892, 0.892, 37)

    # Funcoes pares suaves (ay^2, ay^4) -> derivada zero em Y=0, sem quina central!
    def main_x_le(y):
        ay2 = (y / 0.892) ** 2
        return X_FRONT_TIP - 0.195 * ay2 - 0.020 * (ay2 * ay2)

    def main_z_le(y):
        ay2 = (y / 0.892) ** 2
        return 0.086 + 0.034 * ay2

    def main_chord(y):
        ay2 = (y / 0.892) ** 2
        return 0.245 - 0.042 * ay2

    def main_aoa(y):
        ay2 = (y / 0.892) ** 2
        return 4.0 + 4.0 * ay2

    add_wing_element(bm, y_main, main_x_le, main_z_le, main_chord, main_aoa,
                     thickness=0.105, camber=-0.04, n_side=10, mat_idx=0)

    for sign in (1.0, -1.0):
        ys = np.linspace(0.082, 0.888, 19) * sign
        if sign < 0:
            ys = ys[::-1]

        def f1_x(y):
            return main_x_le(y) - main_chord(y) * 0.82

        def f1_z(y):
            ay2 = (y / 0.892) ** 2
            t_in = min(1.0, max(0.0, (abs(y) - 0.082) / 0.14))
            return main_z_le(y) + 0.038 + 0.014 * (t_in * t_in * (3.0 - 2.0 * t_in)) + 0.016 * ay2

        def f1_c(y):
            ay2 = (y / 0.892) ** 2
            return 0.155 - 0.025 * ay2

        def f1_aoa(y):
            ay2 = (y / 0.892) ** 2
            return 14.0 + 6.0 * ay2

        add_wing_element(bm, ys, f1_x, f1_z, f1_c, f1_aoa,
                         thickness=0.095, camber=-0.05, n_side=9, mat_idx=1)

        def f2_x(y):
            return f1_x(y) - f1_c(y) * 0.78

        def f2_z(y):
            ay2 = (y / 0.892) ** 2
            t_in = min(1.0, max(0.0, (abs(y) - 0.082) / 0.16))
            return f1_z(y) + 0.042 + 0.016 * (t_in * t_in * (3.0 - 2.0 * t_in)) + 0.020 * ay2

        def f2_c(y):
            ay2 = (y / 0.892) ** 2
            return 0.125 - 0.020 * ay2

        def f2_aoa(y):
            ay2 = (y / 0.892) ** 2
            return 25.0 + 7.0 * ay2

        add_wing_element(bm, ys, f2_x, f2_z, f2_c, f2_aoa,
                         thickness=0.088, camber=-0.05, n_side=9, mat_idx=0)

        pylon_poly = [
            (2.82, 0.092),
            (2.79, 0.165),
            (2.66, 0.178),
            (2.68, 0.092),
        ]
        add_extruded_plate_y(bm, pylon_poly, sign * 0.068, 0.014, mat_idx=0)

        ep_poly = [
            (2.76, 0.092),
            (2.75, 0.175),
            (2.70, 0.255),
            (2.62, 0.302),
            (2.50, 0.318),
            (2.39, 0.305),
            (2.35, 0.220),
            (2.35, 0.128),
            (2.50, 0.096),
        ]
        add_extruded_plate_y(bm, ep_poly, sign * 0.894, 0.014, mat_idx=0)

        fp_poly = [
            (2.75, sign * 0.896),
            (2.70, sign * 0.928),
            (2.37, sign * 0.922),
            (2.35, sign * 0.896),
        ]
        if sign < 0:
            fp_poly = list(reversed(fp_poly))
        add_extruded_plate_z(bm, fp_poly, 0.088, 0.100, mat_idx=0)

        wl_poly = [
            (2.65, sign * 0.898),
            (2.56, sign * 0.936),
            (2.41, sign * 0.932),
            (2.42, sign * 0.898),
        ]
        if sign < 0:
            wl_poly = list(reversed(wl_poly))
        add_extruded_plate_z(bm, wl_poly, 0.205, 0.222, mat_idx=1)

    return link_mesh_object("front_wing", bm, [mats["body_dark"], mats["body"]], sharp_deg=32.0)


def build_rear_wing(mats):
    """Asa traseira 2026: 3 elementos, SEM beam wing, comprimento exato ate X=-2.640 m."""
    bm = bmesh.new()

    y_rw = np.linspace(-0.482, 0.482, 21)

    def rw1_x(y):
        return -2.235

    def rw1_z(y):
        ay = abs(y) / 0.482
        return 0.688 + 0.026 * (ay ** 2)

    def rw1_c(y):
        ay = abs(y) / 0.482
        return 0.238 - 0.024 * (ay ** 2)

    def rw1_aoa(y):
        return 14.0

    add_wing_element(bm, y_rw, rw1_x, rw1_z, rw1_c, rw1_aoa,
                     thickness=0.11, camber=-0.06, n_side=10, mat_idx=0)

    def rw2_x(y):
        return -2.395

    def rw2_z(y):
        ay = abs(y) / 0.482
        return 0.774 + 0.014 * (ay ** 2)

    def rw2_c(y):
        return 0.145

    def rw2_aoa(y):
        return 25.0

    add_wing_element(bm, y_rw, rw2_x, rw2_z, rw2_c, rw2_aoa,
                     thickness=0.10, camber=-0.05, n_side=9, mat_idx=1)

    def rw3_x(y):
        return -2.512

    def rw3_z(y):
        return 0.858

    def rw3_c(y):
        return 0.150

    def rw3_aoa(y):
        return 33.0

    add_wing_element(bm, y_rw, rw3_x, rw3_z, rw3_c, rw3_aoa,
                     thickness=0.09, camber=-0.04, n_side=9, mat_idx=0)

    for sign in (1.0, -1.0):
        ep_poly = [
            (-2.185, 0.650),
            (-2.200, 0.835),
            (-2.240, 0.918),
            (-2.340, 0.942),
            (-2.510, 0.948),
            (-2.615, 0.948),
            (-2.640, 0.900),
            (-2.636, 0.775),
            (-2.560, 0.625),
            (-2.435, 0.472),
            (-2.315, 0.448),
            (-2.240, 0.492),
            (-2.205, 0.575),
        ]
        add_extruded_plate_y(bm, ep_poly, sign * 0.486, 0.014, mat_idx=0)

        for sx_y in (0.19, 0.36):
            sep1 = [
                (-2.385, 0.732),
                (-2.445, 0.778),
                (-2.465, 0.766),
                (-2.405, 0.720),
            ]
            add_extruded_plate_y(bm, sep1, sign * sx_y, 0.006, mat_idx=0)
            sep2 = [
                (-2.500, 0.818),
                (-2.555, 0.865),
                (-2.572, 0.854),
                (-2.518, 0.808),
            ]
            add_extruded_plate_y(bm, sep2, sign * sx_y, 0.006, mat_idx=0)

    swan_poly = [
        (-2.16, 0.305),
        (-2.23, 0.540),
        (-2.21, 0.715),
        (-2.31, 0.735),
        (-2.34, 0.700),
        (-2.29, 0.520),
        (-2.24, 0.295),
    ]
    add_extruded_plate_y(bm, swan_poly, 0.0, 0.022, mat_idx=0)

    add_box(bm, Vector((-2.44, 0.0, 0.816)), (0.125, 0.036, 0.052), mat_idx=0)

    return link_mesh_object("rear_wing", bm, [mats["body_dark"], mats["body"]], sharp_deg=30.0)


def build_suspension_front(mats):
    """Suspensao dianteira simplificada: double wishbone + pushrod + barra de direcao + uprights."""
    bm = bmesh.new()
    xf = X_FRONT_AXLE

    for sign in (1.0, -1.0):
        u_out = Vector((xf, sign * 0.68, 0.465))
        add_tube(bm, [Vector((xf + 0.16, sign * 0.160, 0.442)), u_out], 0.015, 0.009, n_seg=8, mat_idx=0)
        add_tube(bm, [Vector((xf - 0.24, sign * 0.185, 0.422)), u_out], 0.015, 0.009, n_seg=8, mat_idx=0)

        l_out = Vector((xf, sign * 0.68, 0.225))
        add_tube(bm, [Vector((xf + 0.14, sign * 0.150, 0.185)), l_out], 0.016, 0.010, n_seg=8, mat_idx=0)
        add_tube(bm, [Vector((xf - 0.26, sign * 0.175, 0.175)), l_out], 0.016, 0.010, n_seg=8, mat_idx=0)

        add_tube(bm, [Vector((xf - 0.02, sign * 0.65, 0.240)), Vector((xf - 0.10, sign * 0.175, 0.472))],
                 0.012, 0.008, n_seg=8, mat_idx=0)

        add_tube(bm, [Vector((xf + 0.06, sign * 0.162, 0.320)), Vector((xf + 0.05, sign * 0.67, 0.340))],
                 0.011, 0.008, n_seg=8, mat_idx=0)

        add_tube(bm, [Vector((xf, sign * 0.64, WHEEL_R)), Vector((xf, sign * 0.74, WHEEL_R))],
                 0.098, 0.098, n_seg=18, mat_idx=0, up_hint=Vector((1, 0, 0)))

    return link_mesh_object("suspension_front", bm, [mats["susp"]], sharp_deg=40.0)


def build_suspension_rear(mats):
    """Suspensao traseira simplificada: double wishbone + pullrod + semi-eixo (driveshaft) + uprights."""
    bm = bmesh.new()
    xr = X_REAR_AXLE

    for sign in (1.0, -1.0):
        u_out = Vector((xr, sign * 0.59, 0.455))
        add_tube(bm, [Vector((xr + 0.22, sign * 0.150, 0.405)), u_out], 0.015, 0.009, n_seg=8, mat_idx=0)
        add_tube(bm, [Vector((xr - 0.28, sign * 0.112, 0.372)), u_out], 0.015, 0.009, n_seg=8, mat_idx=0)

        l_out = Vector((xr, sign * 0.59, 0.225))
        add_tube(bm, [Vector((xr + 0.24, sign * 0.160, 0.185)), l_out], 0.016, 0.010, n_seg=8, mat_idx=0)
        add_tube(bm, [Vector((xr - 0.28, sign * 0.112, 0.195)), l_out], 0.016, 0.010, n_seg=8, mat_idx=0)

        add_tube(bm, [Vector((xr + 0.02, sign * 0.56, 0.440)), Vector((xr + 0.12, sign * 0.158, 0.200))],
                 0.012, 0.008, n_seg=8, mat_idx=0)

        add_tube(bm, [Vector((xr, sign * 0.135, 0.305)), Vector((xr, sign * 0.62, WHEEL_R))],
                 0.018, 0.018, n_seg=10, mat_idx=0)

        add_tube(bm, [Vector((xr, sign * 0.55, WHEEL_R)), Vector((xr, sign * 0.65, WHEEL_R))],
                 0.106, 0.106, n_seg=18, mat_idx=0, up_hint=Vector((1, 0, 0)))

    return link_mesh_object("suspension_rear", bm, [mats["susp"]], sharp_deg=40.0)


def build_wheel(name, cx, cy, width, is_left, mats):
    """Roda 2026: diametro externo exato 0.710 m, aro 18" (0.457 m) concavo com 7 raios e centerlock."""
    bm = bmesh.new()
    n_seg = 48
    hw = width * 0.5
    sign_out = 1.0 if is_left else -1.0

    tyre_profile = [
        (-hw * 0.89, RIM_R),
        (-hw * 0.97, RIM_R + 0.042),
        (-hw * 1.00, WHEEL_R - 0.036),
        (-hw * 0.94, WHEEL_R - 0.007),
        (-hw * 0.74, WHEEL_R),
        (0.0, WHEEL_R),
        (hw * 0.74, WHEEL_R),
        (hw * 0.94, WHEEL_R - 0.007),
        (hw * 1.00, WHEEL_R - 0.036),
        (hw * 0.97, RIM_R + 0.042),
        (hw * 0.89, RIM_R),
    ]

    rings = []
    for yl, r in tyre_profile:
        ring = []
        for k in range(n_seg):
            ang = 2.0 * math.pi * k / n_seg
            ring.append(Vector((cx + r * math.cos(ang), cy + yl, WHEEL_R + r * math.sin(ang))))
        rings.append(ring)
    add_loft(bm, rings, cap_start=False, cap_end=False, mat_idx=0)

    rim_profile = [
        (sign_out * hw * 0.89, RIM_R),
        (sign_out * hw * 0.87, RIM_R - 0.016),
        (sign_out * hw * 0.52, RIM_R - 0.024),
        (sign_out * hw * 0.15, RIM_R - 0.028),
        (-sign_out * hw * 0.86, RIM_R - 0.025),
        (-sign_out * hw * 0.89, RIM_R),
    ]
    rim_rings = []
    for yl, r in rim_profile:
        ring = []
        for k in range(n_seg):
            ang = 2.0 * math.pi * k / n_seg
            ring.append(Vector((cx + r * math.cos(ang), cy + yl, WHEEL_R + r * math.sin(ang))))
        rim_rings.append(ring)
    add_loft(bm, rim_rings, cap_start=False, cap_end=False, mat_idx=1)

    hub_rings = [
        [Vector((cx + 0.062 * math.cos(2 * math.pi * k / 18), cy - sign_out * hw * 0.35,
                 WHEEL_R + 0.062 * math.sin(2 * math.pi * k / 18))) for k in range(18)],
        [Vector((cx + 0.056 * math.cos(2 * math.pi * k / 18), cy + sign_out * hw * 0.38,
                 WHEEL_R + 0.056 * math.sin(2 * math.pi * k / 18))) for k in range(18)],
        [Vector((cx + 0.034 * math.cos(2 * math.pi * k / 18), cy + sign_out * hw * 0.56,
                 WHEEL_R + 0.034 * math.sin(2 * math.pi * k / 18))) for k in range(18)],
    ]
    add_loft(bm, hub_rings, cap_start=True, cap_end=True, mat_idx=1)

    n_spokes = 7
    for s in range(n_spokes):
        ang = 2.0 * math.pi * s / n_spokes
        p_in = Vector((cx + 0.052 * math.cos(ang), cy + sign_out * hw * 0.32, WHEEL_R + 0.052 * math.sin(ang)))
        p_out = Vector((cx + (RIM_R - 0.015) * math.cos(ang), cy + sign_out * hw * 0.62,
                        WHEEL_R + (RIM_R - 0.015) * math.sin(ang)))
        add_tube(bm, [p_in, p_out], 0.012, 0.009, n_seg=6, cap=True, mat_idx=1, up_hint=Vector((0, 1, 0)))

    drum_rings = [
        [Vector((cx + (RIM_R - 0.034) * math.cos(2 * math.pi * k / 24), cy - sign_out * hw * 0.28,
                 WHEEL_R + (RIM_R - 0.034) * math.sin(2 * math.pi * k / 24))) for k in range(24)],
        [Vector((cx + (RIM_R - 0.034) * math.cos(2 * math.pi * k / 24), cy - sign_out * hw * 0.55,
                 WHEEL_R + (RIM_R - 0.034) * math.sin(2 * math.pi * k / 24))) for k in range(24)],
    ]
    add_loft(bm, drum_rings, cap_start=True, cap_end=True, mat_idx=2)

    return link_mesh_object(name, bm, [mats["tyre"], mats["rim"], mats["susp"]], sharp_deg=36.0)


def build_provisional_stripe(mats):
    """Faixa provisoria bicolor (vermelha + branca, D4 B) suavizada e aderida a superficie."""
    bm = bmesh.new()

    def add_ribbon_along_stations(pts_xyzw, sign):
        for mat_idx, z_off, h_scale in ((0, 0.52, 0.56), (1, -0.48, 0.44)):
            rings = []
            for x, y_surf, zm, wz in pts_xyzw:
                z0 = zm + (z_off - 0.5 * h_scale) * wz
                z1 = zm + (z_off + 0.5 * h_scale) * wz
                yi = sign * max(0.0, y_surf - 0.012)
                yo = sign * (y_surf + 0.0025)
                ring = [
                    Vector((x, yi, z0)),
                    Vector((x, yo, z0)),
                    Vector((x, yo, z1)),
                    Vector((x, yi, z1)),
                ]
                if sign < 0:
                    ring = list(reversed(ring))
                rings.append(ring)
            add_loft(bm, rings, cap_start=True, cap_end=True, mat_idx=mat_idx)

    # Trecho 1: Bico -> lateral do cockpit (uma unica spline monotona sem desvio em S)
    nose_ctrl_pts = []
    for x, hw, zb, zt, pw in NOSE_STATIONS_CTRL:
        if x > 2.25:
            continue
        cz = 0.5 * (zb + zt)
        rz = 0.5 * (zt - zb)
        zm = cz + 0.52 * rz
        ca_pow = max(0.05, 1.0 - (0.52 ** max(2.0, pw)))
        y_surf = hw * (ca_pow ** (1.0 / max(2.0, pw)))
        nose_ctrl_pts.append((x, y_surf, zm, 0.025))
    nose_ctrl_pts.extend([
        (0.30, 0.258, 0.542, 0.025),
        (0.02, 0.270, 0.534, 0.025),
        (-0.22, 0.272, 0.550, 0.023),
        (-0.42, 0.268, 0.570, 0.016),
    ])
    nose_ribbon = catmull_rom_resample(nose_ctrl_pts, subdivisions=2)

    # Trecho 2: Ombro externo do sidepod (com afinamento suave nas pontas)
    sp_samples = catmull_rom_resample(SIDEPOD_STATIONS_CTRL, subdivisions=2)
    sidepod_ribbon = []
    for x, yin, ysh, ylo, zbot, zund, zsh, zti in sp_samples:
        if x > 0.34 or x < -1.86:
            continue
        zm = zsh - 0.032
        t_front = min(1.0, max(0.25, (0.35 - x) / 0.14))
        t_back = min(1.0, max(0.25, (x + 1.88) / 0.25))
        wz = 0.032 * min(t_front, t_back)
        sidepod_ribbon.append((x, ysh * 0.996, zm, wz))

    for sign in (1.0, -1.0):
        add_ribbon_along_stations(nose_ribbon, sign)
        add_ribbon_along_stations(sidepod_ribbon, sign)

    # Faixa transversal fina e colada ao contorno curvo do topo do bico (s1234)
    def nose_top_arc(x, y_scale=0.80, dz=0.002):
        # interpola linearmente em NOSE_STATIONS_CTRL para encontrar perfil exato do bico em X
        for a, b in zip(NOSE_STATIONS_CTRL[:-1], NOSE_STATIONS_CTRL[1:]):
            if a[0] >= x >= b[0]:
                t = (a[0] - x) / max(1e-6, a[0] - b[0])
                hw = a[1] * (1 - t) + b[1] * t
                zb = a[2] * (1 - t) + b[2] * t
                zt = a[3] * (1 - t) + b[3] * t
                pw = a[4] * (1 - t) + b[4] * t
                cz, rz = 0.5 * (zb + zt), 0.5 * (zt - zb)
                ring_top, ring_bot = [], []
                for k in range(9):
                    u = -1.0 + 2.0 * k / 8.0
                    sy = u * y_scale
                    sz = max(0.0, 1.0 - abs(sy) ** pw) ** (1.0 / pw)
                    sz = min(sz, 1.0 - 0.07 * (1.0 - abs(sy)))
                    y = sy * hw
                    z = cz + sz * rz
                    ring_top.append(Vector((x, y, z + dz)))
                    ring_bot.append(Vector((x, y, z - 0.006)))
                return ring_top + list(reversed(ring_bot))
        return []

    for mat_idx, xa, xb in ((0, 2.15, 2.085), (1, 2.085, 2.035)):
        ra = nose_top_arc(xa)
        rb = nose_top_arc(xb)
        if ra and rb:
            add_loft(bm, [ra, rb], cap_start=True, cap_end=True, mat_idx=mat_idx)

    return link_mesh_object("provisional_stripe", bm, [mats["stripe_red"], mats["stripe_white"]], sharp_deg=35.0)


def build_all_parts():
    mats = create_materials()
    parts = [
        build_nose(mats),
        build_monocoque(mats),
        build_engine_cover(mats),
        build_sidepods(mats),
        build_floor(mats),
        build_halo(mats),
        build_front_wing(mats),
        build_rear_wing(mats),
        build_suspension_front(mats),
        build_suspension_rear(mats),
        build_wheel("wheel_fl", X_FRONT_AXLE, WHEEL_CY_FRONT, TYRE_W_FRONT, True, mats),
        build_wheel("wheel_fr", X_FRONT_AXLE, -WHEEL_CY_FRONT, TYRE_W_FRONT, False, mats),
        build_wheel("wheel_rl", X_REAR_AXLE, WHEEL_CY_REAR, TYRE_W_REAR, True, mats),
        build_wheel("wheel_rr", X_REAR_AXLE, -WHEEL_CY_REAR, TYRE_W_REAR, False, mats),
        build_provisional_stripe(mats),
    ]
    return parts


# ---------------------------------------------------------------------------
# Medicao e exportacao GLB
# ---------------------------------------------------------------------------
def object_bounds(objs):
    low = Vector((float("inf"),) * 3)
    high = Vector((float("-inf"),) * 3)
    for obj in objs:
        for v in obj.data.vertices:
            p = obj.matrix_world @ v.co
            for i in range(3):
                low[i] = min(low[i], p[i])
                high[i] = max(high[i], p[i])
    return low, high


def measure_parts(parts):
    per_piece = {}
    total_tris = 0
    total_verts = 0
    for obj in parts:
        obj.data.calc_loop_triangles()
        tris = len(obj.data.loop_triangles)
        verts = len(obj.data.vertices)
        lo, hi = object_bounds([obj])
        sz = hi - lo
        per_piece[obj.name] = {
            "triangles": tris,
            "vertices": verts,
            "size_xyz_m": [round(sz.x, 4), round(sz.y, 4), round(sz.z, 4)],
            "min_xyz_m": [round(lo.x, 4), round(lo.y, 4), round(lo.z, 4)],
            "max_xyz_m": [round(hi.x, 4), round(hi.y, 4), round(hi.z, 4)],
        }
        total_tris += tris
        total_verts += verts

    low, high = object_bounds(parts)
    size = high - low

    by_name = {o.name: o for o in parts}
    wfl_lo, wfl_hi = object_bounds([by_name["wheel_fl"]])
    wrl_lo, wrl_hi = object_bounds([by_name["wheel_rl"]])
    front_cx = 0.5 * (wfl_lo.x + wfl_hi.x)
    rear_cx = 0.5 * (wrl_lo.x + wrl_hi.x)
    wheelbase = front_cx - rear_cx
    wheel_d_front = wfl_hi.z - wfl_lo.z
    wheel_d_rear = wrl_hi.z - wrl_lo.z

    def pct_err(val, target):
        return round((val - target) / target * 100.0, 3)

    return {
        "axes_blender": "Z-up, front +X, left +Y, origin on ground at wheelbase midpoint",
        "axes_glb_threejs": "Y-up (export_yup=True), front +X, right +Z, origin on ground at wheelbase midpoint",
        "total_triangles": total_tris,
        "total_vertices": total_verts,
        "budget_triangles": MAX_TRIANGLES,
        "within_budget": total_tris <= MAX_TRIANGLES,
        "bbox_blender_min_xyz_m": [round(low.x, 4), round(low.y, 4), round(low.z, 4)],
        "bbox_blender_max_xyz_m": [round(high.x, 4), round(high.y, 4), round(high.z, 4)],
        "bbox_size_blender_xyz_m": [round(size.x, 4), round(size.y, 4), round(size.z, 4)],
        "bbox_size_glb_yup_xyz_m": [round(size.x, 4), round(size.z, 4), round(size.y, 4)],
        "measurements_m": {
            "length": round(size.x, 4),
            "width": round(size.y, 4),
            "height": round(size.z, 4),
            "wheelbase": round(wheelbase, 4),
            "wheel_diameter_front": round(wheel_d_front, 4),
            "wheel_diameter_rear": round(wheel_d_rear, 4),
            "ground_clearance_min_z": round(low.z, 5),
            "axle_midpoint_x": round(0.5 * (front_cx + rear_cx), 5),
        },
        "targets_m": {
            "length": TARGET_LENGTH,
            "width": TARGET_WIDTH,
            "height_ref": TARGET_HEIGHT,
            "wheelbase": TARGET_WHEELBASE,
            "wheel_diameter": TARGET_WHEEL_D,
        },
        "error_pct": {
            "length": pct_err(size.x, TARGET_LENGTH),
            "width": pct_err(size.y, TARGET_WIDTH),
            "wheelbase": pct_err(wheelbase, TARGET_WHEELBASE),
            "wheel_diameter_front": pct_err(wheel_d_front, TARGET_WHEEL_D),
            "wheel_diameter_rear": pct_err(wheel_d_rear, TARGET_WHEEL_D),
        },
        "pieces": per_piece,
    }


def export_glb(parts, output_path):
    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in parts:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.export_scene.gltf(
        filepath=output_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
    )
    digest = hashlib.sha256()
    with open(output_path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    return {
        "path": os.path.abspath(output_path),
        "bytes": os.path.getsize(output_path),
        "sha256": digest.hexdigest(),
    }


# ---------------------------------------------------------------------------
# Fonte bitmap 5x7 embutida
# ---------------------------------------------------------------------------
FONT_5X7 = {
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "B": ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
    "C": ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
    "D": ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "F": ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
    "G": ["01111", "10000", "10000", "10111", "10001", "10001", "01110"],
    "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    "I": ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
    "J": ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
    "K": ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
    "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    "M": ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "P": ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    "Q": ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    "V": ["10001", "10001", "10001", "10001", "01010", "01010", "00100"],
    "W": ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
    "X": ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
    "Y": ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
    "Z": ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
    "0": ["01110", "10011", "10101", "10101", "11001", "10001", "01110"],
    "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
    "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
    "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
    "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
    "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
    "6": ["01110", "10000", "11110", "10001", "10001", "10001", "01110"],
    "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
    "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
    "9": ["01110", "10001", "10001", "01111", "00001", "00001", "01110"],
    ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
    ",": ["00000", "00000", "00000", "00000", "00100", "00100", "01000"],
    ":": ["00000", "01100", "01100", "00000", "01100", "01100", "00000"],
    "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
    "+": ["00000", "00100", "00100", "11111", "00100", "00100", "00000"],
    "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
    "%": ["11001", "11010", "00010", "00100", "01000", "01011", "10011"],
    "&": ["01100", "10010", "10100", "01000", "10101", "10010", "01101"],
    "(": ["00010", "00100", "01000", "01000", "01000", "00100", "00010"],
    ")": ["01000", "00100", "00010", "00010", "00010", "00100", "01000"],
    "=": ["00000", "00000", "11111", "00000", "11111", "00000", "00000"],
    "|": ["00100", "00100", "00100", "00100", "00100", "00100", "00100"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
}


def draw_text(img_topdown, x0, y0, text, scale=2, color=(0.95, 0.96, 0.97, 1.0)):
    h, w, _ = img_topdown.shape
    cx = x0
    for ch in text.upper():
        glyph = FONT_5X7.get(ch, FONT_5X7[" "])
        for ry, row in enumerate(glyph):
            for rx, bit in enumerate(row):
                if bit == "1":
                    py0 = y0 + ry * scale
                    px0 = cx + rx * scale
                    py1 = min(h, py0 + scale)
                    px1 = min(w, px0 + scale)
                    if py0 >= 0 and px0 >= 0 and py0 < h and px0 < w:
                        img_topdown[py0:py1, px0:px1] = color
        cx += 6 * scale


# ---------------------------------------------------------------------------
# Renderizacao da prancha comparativa (grade 3x3 + caixa de medidas + closes)
# ---------------------------------------------------------------------------
def add_measurement_cage(metrics):
    red = make_material("ref_cage_red", (1.0, 0.06, 0.04, 1.0), roughness=0.5,
                        emission=((1.0, 0.08, 0.05, 1.0), 3.0))
    objs = []
    h = metrics["measurements_m"]["height"]
    cx = 0.5 * (X_FRONT_TIP + X_REAR_TIP)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(cx, 0.0, h * 0.5))
    box = bpy.context.active_object
    box.name = "_ref_bbox"
    box.scale = (TARGET_LENGTH, TARGET_WIDTH, h)
    box.data.materials.append(red)
    w = box.modifiers.new("wire", "WIREFRAME")
    w.thickness = 0.013
    w.use_replace = True
    objs.append(box)

    for ax, ty_w, cy in ((X_FRONT_AXLE, TYRE_W_FRONT, WHEEL_CY_FRONT),
                         (X_REAR_AXLE, TYRE_W_REAR, WHEEL_CY_REAR)):
        for sign in (-1.0, 1.0):
            bpy.ops.mesh.primitive_cylinder_add(
                vertices=40,
                radius=WHEEL_R,
                depth=ty_w,
                location=(ax, sign * cy, WHEEL_R),
                rotation=(math.pi * 0.5, 0.0, 0.0),
            )
            wc = bpy.context.active_object
            wc.name = f"_ref_wheel_{ax:.1f}_{sign:+.0f}"
            wc.data.materials.append(red)
            wm = wc.modifiers.new("wire", "WIREFRAME")
            wm.thickness = 0.009
            wm.use_replace = True
            objs.append(wc)
    return objs


def load_image_fitted(path, target_w, target_h, bg=(0.76, 0.77, 0.79, 1.0)):
    canvas = np.empty((target_h, target_w, 4), dtype=np.float32)
    canvas[:, :] = bg
    if not path or not os.path.isfile(path):
        draw_text(canvas, 30, target_h // 2, "REF NAO ENCONTRADA", scale=3, color=(0.7, 0.1, 0.1, 1.0))
        return canvas

    img = bpy.data.images.load(path)
    iw, ih = img.size[0], img.size[1]
    scale = min(target_w / max(iw, 1), target_h / max(ih, 1))
    nw = max(1, int(round(iw * scale)))
    nh = max(1, int(round(ih * scale)))
    img.scale(nw, nh)
    buf = np.empty(nw * nh * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    bpy.data.images.remove(img)
    arr = buf.reshape(nh, nw, 4)[::-1, :, :]
    oy = (target_h - nh) // 2
    ox = (target_w - nw) // 2
    canvas[oy:oy + nh, ox:ox + nw] = arr
    return canvas


def render_tile(scene, cam, loc, target, ortho_scale=None, lens=55.0, up_axis="Y", folder=".", tag="v"):
    cam.location = Vector(loc)
    direction = (Vector(target) - Vector(loc)).normalized()
    if abs(direction.z) > 0.98:
        cam.rotation_euler = (0.0, 0.0, math.pi)
    else:
        cam.rotation_euler = direction.to_track_quat("-Z", up_axis).to_euler()

    if ortho_scale is not None:
        cam.data.type = "ORTHO"
        cam.data.ortho_scale = ortho_scale
    else:
        cam.data.type = "PERSP"
        cam.data.lens = lens
    cam.data.clip_start = 0.05
    cam.data.clip_end = 150.0

    filepath = os.path.join(folder, f"{tag}.png")
    scene.render.filepath = filepath
    bpy.ops.render.render(write_still=True)

    img = bpy.data.images.load(filepath)
    w, h = img.size[0], img.size[1]
    buf = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    bpy.data.images.remove(img)
    return buf.reshape(h, w, 4)[::-1, :, :].copy()


def render_sheet(parts, metrics, args):
    scene = bpy.context.scene
    for engine in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
        try:
            scene.render.engine = engine
            break
        except TypeError:
            continue

    tw, th = args.tile_w, args.tile_h
    scene.render.resolution_x = tw
    scene.render.resolution_y = th
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "Standard"

    world = bpy.data.worlds.new("studio_bg")
    if world.node_tree is None:
        world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.68, 0.69, 0.71, 1.0)
    bg.inputs["Strength"].default_value = 0.78
    scene.world = world

    # Chao amplo continuo em cinza estudio neutro (sem linha de horizonte proxima)
    bpy.ops.mesh.primitive_plane_add(size=120.0, location=(0.0, 0.0, -0.002))
    ground = bpy.context.active_object
    ground.name = "_studio_floor"
    ground.data.materials.append(make_material("_floor_mat", (0.58, 0.59, 0.61, 1.0), roughness=0.90))

    for name, energy, direction in (
        ("key", 1.80, (0.60, 0.70, 1.0)),
        ("fill", 0.58, (-0.70, -0.60, 0.55)),
        ("rim", 0.68, (-0.95, 0.35, 0.65)),
    ):
        light = bpy.data.objects.new(name, bpy.data.lights.new(name, "SUN"))
        light.data.energy = energy
        light.rotation_euler = Vector(direction).to_track_quat("Z", "Y").to_euler()
        scene.collection.objects.link(light)

    cam = bpy.data.objects.new("sheet_cam", bpy.data.cameras.new("sheet_cam"))
    scene.collection.objects.link(cam)
    scene.camera = cam

    cage_objs = add_measurement_cage(metrics)

    def set_cage(visible):
        for o in cage_objs:
            o.hide_render = not visible

    cx = 0.5 * (X_FRONT_TIP + X_REAR_TIP)  # +0.16 m
    folder = tempfile.mkdtemp(prefix="drf01-sheet-")
    try:
        # 1) 3/4 frontal com respiro confortavel nos 4 lados (mesmo angulo de s1234/s77)
        set_cage(False)
        ground.hide_render = False
        t_34 = render_tile(scene, cam, (6.9, 4.7, 2.25), (0.28, 0.0, 0.34), lens=54.0, folder=folder, tag="34")

        # 2) Lateral ortografica + caixa de medidas
        set_cage(True)
        ground.hide_render = True
        t_side = render_tile(scene, cam, (cx, 12.0, 0.50), (cx, 0.0, 0.50), ortho_scale=6.4, folder=folder, tag="side")

        # 3) Topo ortografica + caixa de medidas
        t_top = render_tile(scene, cam, (cx, 0.0, 12.0), (cx, 0.0, 0.0), ortho_scale=6.4, folder=folder, tag="top")

        # 4) Frente ortografica + caixa de medidas
        t_front = render_tile(scene, cam, (12.0, 0.0, 0.50), (0.0, 0.0, 0.50), ortho_scale=2.55, folder=folder, tag="front")

        # 5-6) Referencias s1234 e s77
        t_ref_1234 = load_image_fitted(args.ref_s1234, tw, th)
        t_ref_77 = load_image_fitted(args.ref_s77, tw, th)

        # 7) Close: Halo (3 fixacoes) + Cockpit + entrada do sidepod + undercut
        set_cage(False)
        ground.hide_render = False
        t_halo = render_tile(scene, cam, (1.68, 1.55, 1.18), (0.02, 0.08, 0.50), lens=54.0, folder=folder, tag="halo")

        # 8) Close: Asa dianteira inteira (3 elementos + endplate + bico)
        t_fwing = render_tile(scene, cam, (4.35, 2.05, 0.82), (2.48, 0.0, 0.18), lens=52.0, folder=folder, tag="fwing")

        # 9) Close: Asa traseira completa (3 elementos, sem beam wing, difusor)
        t_rwing = render_tile(scene, cam, (-4.35, 1.75, 1.02), (-2.28, 0.0, 0.54), lens=52.0, folder=folder, tag="rwing")
    finally:
        shutil.rmtree(folder, ignore_errors=True)

    header_h = 68
    pad = 8
    total_w = tw * 3 + pad * 4
    total_h = header_h + th * 3 + pad * 4
    sheet = np.empty((total_h, total_w, 4), dtype=np.float32)
    sheet[:, :] = (0.12, 0.13, 0.15, 1.0)

    m = metrics["measurements_m"]
    e = metrics["error_pct"]
    line1 = (
        f"DRF-01 FASE 5 ETAPA 1 BLOCAGEM ({args.round_tag})  |  "
        f"TRIS: {metrics['total_triangles']} / {MAX_TRIANGLES}  |  EIXO: FRENTE +X  ORIGEM CHAO/ENTRE-EIXOS"
    )
    line2 = (
        f"L={m['length']:.3f}M ({e['length']:+.1f}%)  W={m['width']:.3f}M ({e['width']:+.1f}%)  "
        f"H={m['height']:.3f}M  WB={m['wheelbase']:.3f}M ({e['wheelbase']:+.1f}%)  "
        f"RODA F/R={m['wheel_diameter_front']:.3f}/{m['wheel_diameter_rear']:.3f}M"
    )
    draw_text(sheet, 16, 12, line1, scale=2, color=(0.96, 0.97, 0.98, 1.0))
    draw_text(sheet, 16, 38, line2, scale=2, color=(0.95, 0.55, 0.48, 1.0))

    grid = [
        (0, 0, t_34, "DRF-01  3/4 FRONTAL"),
        (0, 1, t_side, "DRF-01  LATERAL + CAIXA MEDIDAS (5.60M / WB 3.40M / D 0.71M)"),
        (0, 2, t_top, "DRF-01  TOPO + CAIXA MEDIDAS (5.60M X 1.90M)"),
        (1, 0, t_front, "DRF-01  FRENTE + CAIXA MEDIDAS (1.90M)"),
        (1, 1, t_ref_1234, "REF S1234 (3/4 - SILHUETA & UNDERCUT)"),
        (1, 2, t_ref_77, "REF S77 (3/4 - ENTRADA DO SIDEPOD)"),
        (2, 0, t_halo, "CLOSE  HALO (3 FIXACOES) + COCKPIT + SIDEPOD"),
        (2, 1, t_fwing, "CLOSE  ASA DIANTEIRA (3 ELEMENTOS + ENDPLATE)"),
        (2, 2, t_rwing, "CLOSE  ASA TRASEIRA (3 ELEMENTOS, SEM BEAM WING)"),
    ]

    for r, c, tile, label in grid:
        y0 = header_h + pad + r * (th + pad)
        x0 = pad + c * (tw + pad)
        sheet[y0:y0 + th, x0:x0 + tw] = tile
        sheet[y0:y0 + 30, x0:x0 + tw, :3] *= 0.25
        sheet[y0:y0 + 30, x0:x0 + tw, 3] = 1.0
        draw_text(sheet, x0 + 10, y0 + 8, label, scale=2, color=(0.96, 0.96, 0.96, 1.0))

    os.makedirs(os.path.dirname(os.path.abspath(args.sheet)), exist_ok=True)
    out = bpy.data.images.new("drf01_sheet", total_w, total_h, alpha=False)
    out.pixels.foreach_set(sheet[::-1, :, :].ravel())
    out.filepath_raw = args.sheet
    out.file_format = "PNG"
    out.save()
    bpy.data.images.remove(out)
    print("DRF01_SHEET_WRITTEN " + os.path.abspath(args.sheet))


def main():
    args = cli_args()
    clear_scene()
    parts = build_all_parts()
    bpy.context.view_layer.update()

    metrics = measure_parts(parts)
    if not metrics["within_budget"]:
        raise SystemExit(
            f"DRF01_OVER_BUDGET triangles={metrics['total_triangles']} budget={MAX_TRIANGLES}"
        )

    file_info = export_glb(parts, args.output)
    report = {
        "blender": bpy.app.version_string,
        "round": args.round_tag,
        "file": file_info,
        "metrics": metrics,
    }
    if args.report:
        os.makedirs(os.path.dirname(os.path.abspath(args.report)), exist_ok=True)
        with open(args.report, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(report, fh, indent=2, ensure_ascii=False)
            fh.write("\n")
        print("DRF01_REPORT_WRITTEN " + os.path.abspath(args.report))

    if args.sheet:
        render_sheet(parts, metrics, args)

    print("DRF01_DONE " + json.dumps({
        "round": args.round_tag,
        "triangles": metrics["total_triangles"],
        "measurements_m": metrics["measurements_m"],
        "error_pct": metrics["error_pct"],
        "sha256": file_info["sha256"],
        "bytes": file_info["bytes"],
    }))


main()
