"""Blender 4.5: run from project root, --factory-startup --disable-autoexec -P tools/build_mannequins.py -- male or female."""
import bpy
import sys
from mathutils import Vector
from math import sin, cos, pi, exp
from pathlib import Path

out = Path.cwd() / 'pose/models'
def joint(name, xyz, parent=None):
    o=bpy.data.objects.new(name,None)
    bpy.context.collection.objects.link(o)
    o.empty_display_type='SPHERE'
    o.empty_display_size=.012
    o.parent=parent
    o.location=Vector(xyz)-(origin[parent] if parent else Vector())
    origin[o]=Vector(xyz)
    return o

def export(name):
    bpy.context.view_layer.update()
    bpy.ops.export_scene.gltf(filepath=str(out/(name+'.glb')),export_format='GLB',
        use_selection=True,export_animations=False,export_cameras=False,export_lights=False)

bpy.ops.wm.read_factory_settings(use_empty=True)
sex=sys.argv[-1]
assert sex in ('male','female')
F=sex=='female'
origin={}
def material(name,color):
    m=bpy.data.materials.new(name)
    m.diffuse_color=(*color,1)
    m.roughness=.43
    return m
shell=material('Porcelain',(.84,.69,.54) if F else (.40,.55,.66))
ball=material('Joint',(.095,.125,.16))
def pivot(name,parent,x,y,z):
    return joint(name,Vector((x,y,z))*.01,parent)

def loft(parent,name,rings,mat=None):
    # rows: height, lateral radius, depth, center X, center Y
    n=16 if name.startswith(('Pin','Finger','Thumb','Ear','Orbit')) else 32
    verts=[]; faces=[]
    for i,(z,w,d,x,y) in enumerate(rings):
        for j in range(n):
            a=j*2*pi/n
            verts.append(Vector((x+w*cos(a),y+d*sin(a),z))*.01-origin[parent])
            if i:
                p=(i-1)*n+j;q=(i-1)*n+(j+1)%n
                faces.append((p,q,q+n,p+n))
    faces.extend([tuple(reversed(range(n))),tuple(range(len(verts)-n,len(verts)))])
    m=bpy.data.meshes.new(name)
    m.from_pydata(verts,[],faces)
    m.materials.append(mat or shell)
    for p in m.polygons:p.use_smooth=True
    o=bpy.data.objects.new(name,m)
    bpy.context.collection.objects.link(o)
    o.parent=parent
    sub=o.modifiers.new('Fairing','SUBSURF')
    sub.levels=sub.render_levels={'Head':3,'Thorax':3,'Pelvic shell':2,'Core':2}.get(name,1)
    return o

def oval(parent,name,x,y,z,w,d,h,mat=ball):
    loft(parent,name,[(z+h*sin(a),w*cos(a),d*cos(a),x,y) for a in [i*pi/12 for i in range(-5,6)]],mat)

base=pivot('Pelvis',None,0,0,0)
def core(parent,name,rows):
    loft(parent,name,[(z,w,d,0,y) for z,w,d,y in rows])

# Paired designs in a common drafting space, with distinct section profiles.
metal=material('Brass',(.85,.43,.12))
metal.metallic=.72
eye=material('Graphite',(.21,.24,.27))
def pin(parent,x,y,z,r,side):
    for i,(radius,offset,mat) in enumerate([(r*.59,.88,ball),(r*.46,.94,metal),(r*.34,.99,eye),(r*.15,1.02,metal)]):
        oval(parent,'Pin.%s.%d'%(side,i),x*(1+offset*r/abs(x)),y,z,.10*r,radius,radius,mat)

core(base,'Pelvic shell',[(87,4,5,-1),(89,8,8,0),(94,12,11,1),(99,16,12.8,1),(104,17,12,1),(107,15,11,1),(108,14,10,1)] if F else
    [(87,4.5,5,-1),(89,7,8,0),(94,11,11,1),(99,15,12,1),(103,16,11,1),(106,15,10,0),(107,14,9,0)])
abd=pivot('Spine',base,0,0,107)
oval(abd,'Lumbar bearing',0,.6,107,13.4,9.5,5)
core(abd,'Core',[(108.6,14,10,0),(110,14.6,10.5,0),(116,11.8,9.2,0),(121,12.6,9.6,0),(126,14.1,10.3,0),(127,13,9.3,0)] if F else
    [(107.7,14,9,0),(110,15.5,10,0),(115,14.6,10.3,0),(120,15.1,10.7,0),(125,16.5,11.4,0),(127,15,10,0)])
torso=pivot('ChestPivot',abd,0,0,127)
oval(torso,'Diaphragm bearing',0,0,127,13 if F else 15,9.6,5)
core(torso,'Thorax',[(127.6,13,9,0),(129,14.8,10,0),(133,15.6,10.7,0),(140,16.8,11.3,0),(146,17.8,10.4,0),(150,19,8.8,.2),(152,13,7.2,.5),(154,6,6,.6),(155,4.7,5,.7)] if F else
    [(127.6,14,10,0),(129,16.7,11,0),(133,18.4,12,0),(138,20.4,12.5,0),(144,22.4,12.3,0),(149,22.3,10,0),(151,18,8.8,.6),(153,10,7.4,1),(156,6,6.5,1)])
neck=pivot('NeckPivot',torso,0,1,154)
oval(neck,'Cervical',0,1,154,4.6 if F else 5.6,5,3)
core(neck,'Neck',[(154.6,5,5,.9),(156,4.6,4.9,1),(160,4.4,5,1),(164,5.3,5.5,1),(166,5,5,1)] if F else
     [(155,6.4,6,1),(157,6.1,5.8,1),(161,5.6,5.8,1),(165,6.3,6.4,1)])
head=pivot('HeadPivot',neck,0,1,163)
oval(head,'Atlas',0,1,163,5,5,3)
core(head,'Head',[(160,1.4,2,-7.7),(161,3.4,5,-4.9),(163,5.35,7,-2.65),(166,6.55,8.4,-1.3),(169,7.45,9.3,-.25),(172,7.55,10,.45),(176,7.98,10.65,.65),(180,7.6,9.9,1),(183,5.6,7.6,1),(184.7,2.6,4,1),(185,1,2,1)] if F else
    [(160,2.4,2.8,-7),(161,4.7,5.8,-4.1),(163,6.6,7.7,-2),(166,7,8.3,-1.3),(169,7.55,9.25,-.1),(172,7.7,10.1,.5),(176,8,10.5,.8),(180,7.45,9.7,.9),(183,5.2,6.9,1),(184.2,2.2,3,1),(184.4,1,2,1)])
for s,side in [(1,'L'),(-1,'R')]:
    def limb(parent,name,rows):
        loft(parent,name+'.'+side,[(z,w,d,s*x,y) for z,w,d,x,y in rows])
    def hinge(parent,name,x,y,z,r):
        obj=pivot(name+'_'+side,parent,s*x,y,z)
        oval(obj,name+' joint.'+side,s*x,y,z,r,r,r)
        if name in ('Elbow','Knee','Wrist','Ankle'):
            pin(obj,s*x,y,z,r,side)
        return obj
    oval(head,'Ear.'+side,7.4*s,.2,169.9,1.13,1.7,3.1,shell)
    oval(head,'Ear inset.'+side,8.3*s,.1,170,.23,.89,1.82,ball)
    # Inset eye apertures on the face plate.
    oval(head,'Orbit.'+side,3.18*s,-8.54,170.92,1.66,.74,.56,eye)
    upper=hinge(torso,'Shoulder',18.8 if F else 21.2,0,146,5.2 if F else 6.1)
    limb(upper,'Upper arm',[(116,2.9,3.5,25,1),(118,3.6,4,25,1),(124,4.1,4.85,24,.4),(129,4.5,5,23,.4),(135,4.15,4.9,22,1),(140,5.4,6,21,.4),(145,5.6,6.1,20,.1),(149,4.4,4.75,19.6,0),(151.4,1.9,2,19,0)] if F else
       [(115.6,3.45,4.25,28,1),(119,4.9,5.3,27,1),(124,5.5,6.5,26.6,0),(128,6.2,7,26.1,-.55),(132,5.8,6.4,25.7,.25),(135,5.2,5.7,25.3,.6),(139,7.3,7.9,24.7,.4),(144,7.9,8.3,23.5,.1),(149,6.1,6.6,22,0),(151.8,3.7,4.2,21,0),(152.4,1.25,2,20,0)])
    ex=25 if F else 28
    lower=hinge(upper,'Elbow',ex,1,114,3.55 if F else 4.22)
    wx=32 if F else 35
    limb(lower,'Forearm',[(87.6,2.2,2.6,wx,-4),(91,2.6,3,wx-.9,-3.6),(98,3,3.7,wx-3,-2.6),(104,4.3,4.9,wx-5,-1),(109,4.4,4.9,ex+.8,.25),(112.4,3.1,3.5,ex,1)] if F else
       [(87.6,2.8,3.2,wx,-4),(91,3,3.4,wx-.8,-3.6),(98,3.9,4.7,wx-3,-2.5),(104,5.45,5.9,wx-4.9,-1),(109,5.65,5.7,ex+1,.2),(112.4,4,4,ex,1)])
    hand=hinge(lower,'Wrist',wx,-4,86,2.75 if F else 3.25)
    limb(hand,'Palm',[(76,1.55,4,wx+1,-5),(77.4,2,4.7,wx+1,-5),(81,2.4,4.3,wx+.8,-4.7),(84.6,1.8,3.1,wx,-4)])
    for i,length in enumerate([7.6,8.4,7.9,6.3]):
        y=-8.25+2.16*i
        limb(hand,'Finger'+str(i),[(77-length,.49,.57,wx-.9,y-.18),(78-length,.9,.89,wx-.4,y-.15),(73,1,1,wx+1,y),(77.5,1,1,wx+1,y)])
    limb(hand,'Thumb',[(74,.65,.75,wx-2.6,-11),(76,1.2,1.3,wx-2.5,-11),(79,1.45,1.55,wx-1.4,-9.5),(82,1.5,1.7,wx,-7)])
    hand.rotation_euler.z=s*.56
    thigh=hinge(base,'Hip',10,0,93,8.45 if F else 8)
    limb(thigh,'Thigh',[(53,4.6,5.1,14,-1),(56,5.2,6.1,13.6,-1.6),(60,6.35,7,13,-1.6),(66,6.8,8.3,12.4,-1),(74,8.2,9.7,12,0),(82,9.45,11.7,11,.1),(89,9.3,11.4,10.5,.6),(93,7.9,9,10,.4),(95,5.2,7,10,.8)] if F else
       [(53,5.15,5.7,14,-1),(57,6.2,6.8,13.35,-1.4),(62,7.55,8.6,12.7,-1.2),(68,7.7,9.4,12.7,-1),(76,9.5,11.2,11.8,-.4),(84,9.5,11.4,10.6,.5),(90,8.1,10,10,1),(94,6.2,7,10,1)])
    shin=hinge(thigh,'Knee',14,-1,51,4.9 if F else 5.45)
    limb(shin,'Calf',[(9.5,3,3.4,17,.6),(13,2.7,3.7,16.8,1.1),(21,3.3,4.6,16.4,2),(29,4.65,5.7,16,2.7),(36,5.65,6.85,15.4,2.5),(41,5.4,6.4,14.8,1.15),(46,4.5,5.4,14.25,-.3),(49,4.4,4.8,14,-1)] if F else
       [(9.5,3.45,3.9,17,.6),(14,3.15,4.1,16.8,1.1),(22,4,5,16.4,1.8),(29,5.65,6.3,16,2.65),(36,6.55,7.55,15,2.55),(40,6.45,7.2,14.65,1.8),(45,5.1,5.85,14.2,-.05),(49,4.7,5.15,14,-1)])
    foot=hinge(shin,'Ankle',17,1,8,3.35 if F else 3.85)
    limb(foot,'Foot',[(0,4.6,12.7,17,-6.7),(0,5.3,13.6,17,-6.5),(2,5.7,14,17,-6.6),(4,5.55,13.5,17,-6.3),(5,4.9,10,17,-3),(7,4.1,6.8,17,-.9),(9,3.4,4.6,17,.7)])
    foot.rotation_euler.z=s*.17
bpy.context.view_layer.update()
bpy.ops.object.select_all(action='SELECT')
for o in list(bpy.context.selected_objects):
    if o.type!='MESH': continue
    bpy.context.view_layer.objects.active=o
    bpy.ops.object.modifier_apply(modifier='Fairing')
    for v in o.data.vertices:
        x,y,z=(v.co+origin[o.parent])*100
        u=abs(x)
        def g(cx,cz,w,h):
            return exp(-((u-cx)/w)**2-((z-cz)/h)**2)
        d=0
        if o.name=='Head' and y<-3:
            d=((.76 if F else 1.1)*g(3.1,172.9-.125*u,2.7,.84)
               -1.12*g(3.2,170.9,2.35,1.25)
               +.83*g(4.9,169,2.35,1.5)+1.2*g(0,170,1,2.65)
               +(1.7 if F else 2.15)*g(0,168.25,1.17,.83)+.84*g(1.24,167.86,.71,.55)
               -.43*g(.89,167.51,.41,.26)+.49*g(0,165.6,2.8,1.8)
               +.42*g(.68,165.55,1.6,.34)-.32*g(.4,165.18+.04*u,2.1,.19)
               +.42*g(.2,164.86,1.8,.35)+.82*g(0,162,2.45,1.21))
        if o.name=='Thorax':
            if y<0:
                if F:
                    d=5.3*g(7.3,136,6.2,5.6)+.52*g(9,148+.14*u,7,.78)
                else:
                    d=(2.95*g(9.6,139,9.4,5.9)-.9*g(0,139,1.05,6.4)
                       -.96*g(10,134+.023*(u-8)**2,8,.93)+.62*g(9,148+.13*u,8,.93)
                       +.94*g(4.4,130,4,2.05))
                d-=.76*g(0,149,1.5,1.25)
            else: d=.65*g(0,139,1.35,17)-1.47*g(10,142,6,7)
        if o.name=='Core' and y<0:
            d=(-.47*g(0,111,.7,.63)+.43*g(5,114,5,7)) if F else (
               .96*g(4.4,124,4,2.5)+.92*g(4,118.8,4,2.3)+.65*g(4,113.8,4,2.35)
               -.5*g(0,113,.7,.65)-.39*g(0,119,.74,8)+.85*g(11,118,2.3,6))
        if o.name.startswith('Thigh') and y<0:
            d=.95*g(10,62,3.5,6)+.73*g(15,75,4,9)
        if o.name.startswith('Calf') and y<0:
            d=.76*g(15,32,1.45,14)
        if o.name.startswith('Foot'):
            v.co.x*=1+.12*exp(-((y+14)/4)**2)-.2*exp(-((y-1)/6)**2)
        # Follow the rib arch and iliac crest at the seams.
        if o.name in ('Core','Thorax','Diaphragm bearing'):
            v.co.z+=.01*(3.3*exp(-(x/8)**2)-1.65)*exp(-((z-127)/5.5)**2)
        if o.name in ('Core','Pelvic shell','Lumbar bearing'):
            v.co.z+=.01*(.011*x*x-1.25)*exp(-((z-107)/5)**2)
        if o.name=='Core':
            v.co.x*=1-.085*exp(-((z-114)/6)**2)
        if o.name=='Thorax':
            v.co.x*=1+.065*exp(-((z-137)/6)**2)
            v.co.z+=.024*g(0,154,10,4)
        if o.name=='Neck':
            v.co.x*=.95
        if o.name.startswith('Upper arm'):
            v.co.x+=.01*(1 if x>0 else -1)*(-1.1*g(19,148,4,4)+.72*g(27,143,4,5))
        if o.name.startswith('Thigh'):
            v.co.z+=.027*g(16,92,5,5)
        if o.name.startswith('Calf'):
            v.co.x+=.006*(1 if x>0 else -1)*g(10,35,4,6)
        v.co.y-=.01*d
    o.data.update()
if F: base.scale=(.935,.915,.92)
bpy.ops.object.select_all(action='DESELECT')
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(Path.cwd()/('models/'+sex.capitalize()+'_Mannequin.blend')))
bpy.ops.object.select_all(action='SELECT')
export(sex)

