# In-vehicle view: plan

Status: **all seven stages are built and part of HmiCraft 1.1.0 (30 December 2026).** Play has the switch **Flat | In vehicle**: the running screens in a sedan, an SUV, a coupe, on a motorcycle, a scooter or in a three-wheeler, by day, at dusk and at night, from the driver's and the passenger's seat, with the driver on the left or on the right. Numbers from the seat stand beside the view, in the Problems panel and on the design. The look of all six vehicles was agreed on. Since stage 7 the numbers of one's own vehicle can be typed in, a cabin model of one's own can be used, and a display can show another project. How the view behaves is in the spec ([07 § 7.15](../spec/07-editor-ux.md#715-play-mode)); this plan has the reasons.

## 1. In short

- Play gets a second way to look at a prototype: **In vehicle**. The running screens appear on the displays of a 3D cabin in their real size, seen from the driver's eyes or from another seat.
- **The cabin fits the screens.** With a 7 inch cluster the housing is small. Without a center screen a closed trim panel takes its place. With a 15 inch center screen the mount grows with it.
- Six vehicles, one after the other: sedan, then SUV and coupe, then motorcycle and scooter, then three-wheeler.
- The cabins are made by our own scripts in Blender, from a table of numbers per vehicle. No downloaded models, no brands.
- They are drawn by our own engine. Nothing is added to the kits that go into a vehicle.
- The view is a design aid. It does not replace the vehicle maker's own ergonomic approval.

## 2. What there was before

HmiCraft 1.0 shows a prototype flat (Play), on a phone or tablet, and as a web page. It has no view inside a vehicle, and a device profile knows pixels but not millimeters.

An earlier 3D study of a cabin, outside HmiCraft, gave two lessons:

1. **Live lighting did not look real.** The light has to be calculated in Blender and stored with the model.
2. **Copying the screens into the 3D picture was slow** (12 to 33 frames per second, the center screen four times a second). The engine has to draw the screens straight onto the surfaces of the cabin.

## 3. What the test of 29 December showed

A rough sedan cabin was built from numbers by a Blender script, its light was calculated, and the engine of version 1.0.1 drew it without any change to the engine.

| Question | Result |
|---|---|
| Can the engine draw it? | Yes: driver and passenger seat, with 12.3 inch cluster and 15.4 inch center screen, and with only a 7 inch cluster |
| Does one housing fit every size? | Yes. It has a bone in each corner. HmiCraft moves the bones (`part.<name>.position`), and corners and edges keep their shape |
| Size of the model | 51,544 triangles, 4.3 MB with one light mood |
| Time to calculate one light mood | 45 s on the development laptop at test quality |
| Time per frame, 1600 × 900 | 10.7 ms on the Intel graphics, 1.1 ms on the NVIDIA chip (cabin alone) |
| Both displays of a rich concept project, 960 × 540 | 13.2 ms on the Intel graphics |

What it taught:

1. **The shadow of a removed screen stays** when the light is calculated with the screen in place. The light of the body must be calculated without the modules (section 7.3).
2. **From the driver's eyes a 12.3 inch cluster is only about 380 of 1600 pixels wide.** The view needs a way to look closer without moving the eyes, and large saved pictures.
3. **The steering wheel hides 16 % of a 12.3 inch cluster** in the test cabin, for an average driver. A real car is built so that hardly anything is hidden, so the numbers of the test cabin are not good enough yet. Stage 1 sets them from real vehicles.
4. The screens in the test were pictures. Live screens are the one part that needs new engine code (section 8.2).

## 4. What the user sees

### 4.1 Where it is

The Play toolbar gets a switch **Flat | In vehicle**. Switching starts the prototype anew, because other displays run then. The settings are in a panel on the right while the view is open.

| Setting | Choices |
|---|---|
| Vehicle | Sedan, SUV, coupe, motorcycle, scooter, three-wheeler |
| Steering | Left or right (cars; on two and three wheels one sits in the middle) |
| Seat | Driver, passenger, rear seat; rider and standing beside it for two wheels |
| Instrument cluster | What it shows, its size, its mount |
| Center screen | On or off, what it shows, its size, its mount (free-standing, built in, upright) |
| Eyes | Short, average, tall |
| Light | Day, dusk, night; color of the light lines |
| Trim | Three colors per vehicle |

First use: the vehicle and the sizes are proposed from the project (1920 × 720 gives a 12.3 inch cluster in a sedan, 800 × 480 on two wheels gives 5 inches). Nothing has to be filled in before the first picture shows.

### 4.2 What a display can show

1. A screen of this project, running.
2. Nothing (the display is there but off).
3. A picture, for a display that is not designed yet (later).
4. A screen of another HmiCraft project, running.

### 4.3 Looking around

- Drag turns the head; the eyes stay where they are. The mouse wheel narrows the view. Double-click goes back.
- Holding `Z` looks closer at the display under the pointer, from the same eye point.
- Clicks and touches on a display go to the prototype. Dragging starts beside the displays, or anywhere with the right mouse button.

### 4.4 Save picture

PNG up to 3840 × 2160, with or without the numbers of section 9. For presentations and reviews.

## 5. What "accurate" means

### 5.1 The displays: exact

A display is entered as its visible area in millimeters. The list of common panels has them filled in. The inch number alone is not enough: a common 7 inch panel with 800 × 480 pixels is 154.08 × 85.92 mm, so its pixels are 7.6 % wider than high and a round dial becomes an ellipse. The view shows that.

| Panel | Visible area | From |
|---|---|---|
| 7 in, 800 × 480 | 154.08 × 85.92 mm | Data sheet |
| 7 in, 1024 × 600 | 154.21 × 85.92 mm | Data sheet |
| 10.25 in, 1920 × 720 | 243.8 × 91.4 mm | Calculated from the diagonal |
| 12.3 in, 1920 × 720 | 292.03 × 109.51 mm | Data sheet |
| 14 in, 1920 × 720 | 333 × 125 mm | Calculated from the diagonal |
| 15.4 in, 1920 × 1200 | 331 × 207 mm | Calculated from the diagonal |

More panels are added in stage 1, each checked against a data sheet. The openings in the model must match within 0.5 mm; a script checks that.

### 5.2 The eyes: measured, with a published rule for short and tall

US crash test reports measure how the figure of an average man sits in each tested car: nose to steering wheel rim, head to windshield, head to roof, chest to dashboard, and the angles of wheel, seat and windshield. The eyes of the _average_ driver follow from that.

_Short_ and _tall_ change the height by 38 mm, as UN Regulation No. 125 does with its points V1 and V2 (665 mm and 589 mm above the seat reference point). A short driver also sits 35 mm closer, a tall one 85 mm further back (estimates).

The passenger's eyes are the mirrored point. Rear seats and two wheels have eye points of their own in the vehicle's numbers.

### 5.3 The vehicles: numbers in a table

Every cabin is built from a file of numbers (mm and degrees):

| Vehicle | Seat height | Eyes above the road | Eyes to cluster | Looking down |
|---|---|---|---|---|
| Sedan (measured) | 253 | 1150 | 732 | 20° |
| SUV (measured) | 330 | 1394 | 721 | 22° |
| Coupe (measured) | 170 | 979 | 724 | 21° |
| Motorcycle (measured) | 805 above the road | 1530 | 698 | 43° |
| Scooter (measured) | 780 above the road | 1550 | 577 | 52° |
| Three-wheeler (measured) | 829 above the road | 1532 | 735 | 30° |

- **Sedan:** the middle values of four sedans of the years 2012 to 2014, from the reports MD5303, M20145100, MC0200 and YC5100. The wheel is tilted 22.4° and its middle is 366 mm in front of the eyes and 248 mm below them; the windshield lies at 24.4°. The place of the cluster is not in the reports: it follows from the dashboard, which is 222 mm behind the middle of the wheel, and from the condition that an average driver sees at least 95 % of a 12.3 inch display.
- **SUV:** the middle values of five SUVs of the years 2009 to 2021, from the reports Q20190305, M20150210, M20215800, FA0201 and 8806-NCAP-20. The wheel is tilted 24.5°, its middle is 355 mm in front of the eyes and 267 mm below them; the windshield lies at 28.8°.
- **Coupe:** one coupe of 2015, report M20150219, because only this one was found with all values. A second one (MC0211, 2012, tested from the side) is within 25 mm for head and roof. The wheel is tilted 18.6°, its middle is 331 mm in front of the eyes and 249 mm below them; the windshield lies at 22.9°.
- **What the numbers showed:** seen from the eyes, wheel and cluster are nearly at the same place in all three cars. The first guesses (looking down 14° in the SUV and 11° in the coupe) were wrong. What differs is the seat height above the floor, the windshield, the roof, and the height above the road. The seat heights (330 and 170 mm) and the heights above the road are not in the reports; they are estimates.
- **Motorcycle and scooter, the rider:** a study of 2024 measured 20 men of average size (175 cm) on a naked motorcycle and on a scooter. Its figure 7 shows their average posture to scale: the eyes are 345 mm behind the grips and 513 mm above them on the motorcycle, 307 and 510 mm on the scooter (read from the figure, about ± 10 mm). Short and tall: 38 mm lower and nearer, 38 mm higher and further back (UN Regulation No. 125 for the height, the spread of the seat position in the study for the rest).
- **Motorcycle and scooter, the vehicle:** measured on side views whose wheelbase is published. From the ends of the handlebar to the middle of the display: 88, 193 and 228 mm ahead and 52, 43 and −13 mm above on three naked motorcycles, 95, 57 and 35 mm ahead and 52, 105 and 53 mm above on three electric scooters. The models use the middle values. The motorcycles are good to about 10 mm. The scooters are rougher: in two of them the display lies partly hidden in its cover, and the third (35 and 53 mm) comes from a photo of a parked scooter with the handlebar turned. Mirrors are 108 and 104 mm across and stand 320 to 360 mm from the middle (UN Regulation No. 81: 94 to 150 mm, at least 280 mm).
- **What these numbers showed:** the first guesses (looking down 38° and 43°) were too small. The eyes and the displays come from different sources, and still the displays face the rider's eyes within 3 to 5 degrees, which speaks for both.
- **Three-wheeler:** measured on the makers' side views of three electric passenger vehicles with wheelbases of 2000, 2039 and 2073 mm. The perspective is taken out by the size of the tires. Two of the makers also show a driver exactly from the side:

  | | A | B | C | Used |
  |---|---|---|---|---|
  | Eyes above the road | 1531 | 1533 | - | 1532 |
  | Eyes behind the ends of the handlebar | 361 | 346 | - | 355 |
  | Handlebar above the road | 1050 | 1071 | 1048 | 1050 |
  | Seat above the road | 829 | 871 | 820 | 829 |
  | Lower edge of the windshield above the road | 1173 | 1236 | 1161 | 1173 |

  The study of 2024 has 307 and 345 mm behind the grips for scooter and motorcycle, which fits. The first guesses for seat and eyes were 150 mm too low. **Not measured is the place of the display:** real ones have it on the handlebar (A) or in the dashboard (B). The model has it in the dashboard behind the handlebar, just below the view of the road; there it is 735 mm from the eyes and faces them within 4°.

### 5.4 Your own vehicle

**Numbers.** Place and tilt of the cluster, the steering wheel (with its diameter) and the center screen can be typed in, from the eyes of an average driver or from the seat reference point. There the angle of the seat back says where the eyes are, by table IV of UN Regulation No. 125: 68 mm behind and 627 mm above for 25° (the middle between its points V1 and V2). The sedan's measured numbers fit that: its eyes were found 68 mm behind the point.

- The dashboard stays around its cluster, and the **eyes** move: only the distances between eyes, wheel and displays count, and so no gap opens in the dashboard. The eyes can move 130 mm forward, 150 mm back and 100 mm up and down (100 and 120 mm on two and three wheels). `unseen.py` keeps the faces that can be seen from there; the models grew by 0.4 MB in all.
- The **wheel** can go 140 mm to the driver, 60 mm to the dashboard, 70 mm up and 100 mm down. The stalks go with it; the **column** is a part of its own that reaches from the wheel to its old place in the dashboard. With a column that only tilts with the wheel, a flat wheel (12°) had it in front of the cluster.
- The free-standing **center screen** is held by the bones in its corners, so its foot stretches (90 mm to the driver, 30 mm to the dashboard, 80 mm up, 40 mm down, 70 mm to the sides). The one of the coupe is built in and stays.
- What does not fit is drawn as near as possible, and the panel says how far off.

**A model.** A GLB of one's own needs four names at most: `ClusterDisplay`, `CenterDisplay`, `DriverEye`, `PassengerEye`. Sizes and places are read from it, also from a compressed one (the box of the surface is always known). It gets the street, a sun with shadows, light from all sides and a point light behind each display, all live: simpler than the light that was calculated for the built-in cabins, but nothing has to be prepared. It is kept in `design/cabin/`, not as an asset, because assets are part of every bundle.

### 5.5 What is not accurate

The shapes are generic. They show size, distance, angle and what covers what. They are not the interior of a certain car, and the numbers are no proof for an approval.

## 6. The cabin as a kit of parts

### 6.1 Modules

| Module | Sizes | How it adapts |
|---|---|---|
| Cluster in a hood | 5 to 14 in | Bones in the four corners; a panel between housing and dashboard closes the gap |
| Free-standing center screen | 8 to 17 in | Bones in the four corners, the foot stays |
| Built-in center screen (coupe) | up to 260 × 137 mm | Frame with bones in the four corners, flush in the console |
| Upright center screen | 10 to 15 in | The same, with a longer console |
| No center screen | - | Sedan: vents, knobs and a shelf; SUV: a clock in the wood; coupe: three round dials |
| Two-wheel display | 4 to 8 in | Motorcycle: a housing with bones in its corners, on a bracket. Scooter: flush in the handlebar cover, behind a black glass that keeps its size |

### 6.2 Rules

- The size of a display comes from its millimeters, never from scaling the whole module. A bezel keeps its width, a corner its radius.
- Every vehicle states the sizes that fit; the panel takes only those.
- A panel of another shape than the design is shown as it is, with a note how much it stretches the design.
- Sedan, SUV and coupe share the housings, the wheel, the doors, the seats and the windows as functions; each car gives them its own numbers and adds what only it has.
- Right-hand drive is the mirrored cabin. Displays, pictograms and texts are not mirrored. The view draws the cabin from the mirrored place and turns the picture round, so light, reflections and street are right without a second model; the pictograms are in the model twice.

## 7. Making the cabins in Blender

### 7.1 Files

| File in `tools/cabins/` | What it does |
|---|---|
| `sedan.json`, `suv.json`, `coupe.json` | The numbers and the colors of each car |
| `build.py` with `dash.py`, `center.py`, `console.py`, `wheel.py`, `body.py`, `rig.py` | Shapes, materials and bones that all cars share |
| `sedan.py`, `suv.py`, `coupe.py` | What only this car has |
| `motorcycle.json`, `scooter.json`, `motorcycle.py`, `scooter.py` | The two-wheelers |
| `three-wheeler.json`, `three-wheeler.py` | The three-wheeler: handlebar and one display as on two wheels, with windshield, dashboard, roof and a bench |
| `unseen.py` | Takes out the faces nobody sees from the seats |
| `ground.py`, `shade.py` | The road below a rider, from the pictures of the street, and the shadow of the vehicle on it |
| `bars.py`, `rig2.py` | What both share: handlebar, grips, keys, levers, mirrors, cables, wheels; and their bones |
| `fit.py` | How a cabin is set to its displays: the same rule for Blender and HmiCraft |
| `check.py` | Measures openings, distances and what the wheel hides, and looks for holes from both seats |
| `outside.py`, `sky.py` | The street around the car, what the door mirrors show, and the light from outside |
| `look.py` | A quick picture with Blender |
| `prepare.py`, `light.py`, `finish.py` | Groups, the layers of light, and their pictures |
| `export.py` | The model as HmiCraft reads it |
| `app.py`, `compact.py` | The files for the editor: the model, the light in layers, the streets |
| `cars.py` | Which car, and how far the eyes can move in it (`REACH`) |
| `icons.mts` | The pictograms on keys, from HmiCraft's own icons |
| `textures.py` | Wood, carbon and perforated leather |
| `dusk.py` | The street at dusk, from the street at night |

Which car a script works on is said by the environment variable `CABIN_CAR`. Blender 4.4 runs without a window. Only we need it; people who use HmiCraft do not.

### 7.2 Budgets

| | Car | Two and three wheels |
|---|---|---|
| Triangles | up to 150,000 | up to 80,000 |
| File | up to 8 MB | up to 5 MB |
| Light pictures | 2048² body, 1024² wheel and modules | 1024² |

Motorcycle, scooter and three-wheeler have 67,000, 47,000 and 87,000 triangles with the road (9,000), and 6.3, 5.1 and 6.5 MB with three moods. Sedan, SUV and coupe have 136,000, 149,000 and 167,000 triangles and take the same time to draw; each car is about 13 MB with three moods, and the streets and roads are shared (2.7 MB). These are the numbers without the faces nobody sees. Its file is 10 MB with one mood, above the budget: 5.9 MB for the shape and 4.3 MB for the pictures. Stage 2 stores the shape in 16-bit numbers (5.2 MB instead of 7.3) and every layer of light on its own: 11.6 MB for day and night together.

### 7.3 Light in layers

The light is calculated once in Blender and stored in pictures, without the colors of the materials. So a trim can be recolored without calculating again. The engine adds the layers with a strength and a color of their own:

1. Day, 2. dusk, 3. night outside, 4. ambient light strips (any color), 5. light of the cluster on what is around it, 6. light of the center screen.

Layers 5 and 6 take the average color of the running screen, so an orange screen really tints the wheel at night.

What stage 1 showed:

- The layers have to stay apart until the engine adds them. Mixed into one picture of 8 bits, the dark parts of a night show blocks, because the light strips are a hundred times brighter.
- The driver keeps light from outside off the wheel. Without that the wheel is too bright at night; about 40 % of the calculated light looks right.
- The `neutral` tone curve looks more like a photo than `agx`: black leather stays black.
- Reflections look calmer with 40 % of the color of the surroundings.

What stage 2 showed: the night pictures of stage 1 were 3 to 30 times brighter than the calculated light, because Blender leaves out strengths below 1 when it writes a model. That brightness is the look that was agreed on, so the view has it as numbers (`NIGHT_EYES` in `apps/editor/src/vehicle/cabin-look.ts`).

What stage 3 showed: dusk needs a street of its own. It is made from the street at night, whose lamps and windows are lit already: it gets an evening sky, and walls and road get the light of that sky (`dusk.py`). At dusk the lines and screens light the cabin with 30 % of their strength at night.

What stage 5 showed:

- **The road below the rider** comes from the same street pictures. They are true to perspective: laid flat on the ground, curbs and lines are straight. What is missing around the eyes (closer than 3 m) is continued along the road, and the dashed line one would ride on is taken out. No new picture was needed.
- The street is turned by 1.4° so that it runs straight ahead, and stands 60 m away instead of 14 m; the road between is ground. So the view from beside is right, too.
- **Mirrors** show the street behind the rider by the law of reflection, point by point, for the eyes of an average rider and a glass with a radius of 1.2 m (UN Regulation No. 81 allows 1.0 to 1.5 m).
- Out in the open there is more light than the street picture has. `dayEyes`, `duskEyes`, `nightEyes` and `shine` in the vehicle's file set the brightness of the vehicle against the street.

What stage 6 showed:

- **The eyes never leave the seat.** Turning the head, looking closer and measuring all happen from the same point. So a face that is turned away from all seats and that no ray from them reaches is never drawn. `unseen.py` takes such faces out: 10 % of the cars, 28 % of motorcycle and scooter, and 44 % of the three-wheeler, whose outside is never seen (138,000 triangles, 77,000 are left). There it happens before the light is calculated, so what one sees gets the whole light picture; what was taken out still throws its shadow. Pictures from both seats of the older vehicles are the same as before.
- Under a roof in the open the light is weaker than on two wheels and stronger than in a car: `dayEyes` 0.55, `duskEyes` 1.4, `nightEyes` 2.4.

The body is calculated **without** the modules. Each module brings its own soft contact shadow, which moves with it. That removes the leftover shadow of section 3.

### 7.4 Materials

Soft-touch grain, leather (also perforated), stitching as real geometry, brushed metal, gloss black, fabric, open-pore wood, carbon. The patterns of wood and carbon lie as a thin dark layer over the lit surface, so they need no light of their own and a trim can change the color below them. Shiny parts mirror a picture of the cabin's surroundings, one per light mood.

### 7.5 Look gates

The look is decided on pictures drawn by our engine, from the same eye point as the reference picture:

1. **Shape** in plain gray.
2. **Materials and light**, day and night.
3. **All sizes and seats.**

Work on a cabin goes on only after a yes.

## 8. In the engine and the app

### 8.1 Each display is its own program

As in a vehicle, cluster and center screen run as two players. They are in one Play page and make their steps in the same frame. What the prototype writes to its data on one display is on the other in the same frame (from the second to the first: in the next), and so are theme and language. `screen.width` stays right for each display. Two projects on two displays share the data fields that have the same path and type: the second one has no waves and recordings of its own for them and gets the values of the first one in every frame; what it writes goes back.

### 8.2 The cabin lies over the running screens

The first plan was to draw the screens into the 3D picture. Built is something simpler: the Play page fills the stage, and each display is bent by the browser (`matrix3d`) to the place where it is seen. Above it lies the cabin, drawn by our engine, with an opening where the glass of each display is. The reflection of the glass is part of the cabin and is added to the screen.

- **Colors stay right** by themselves: no brightness curve touches them. Measured at night, the middle difference to the flat design is 1 of 255 at most; by day the reflection comes on top.
- **Touch** needs nothing new: a click lands on the display. Beside it, it turns the head.
- **A standing view costs nothing** for the cabin: it is drawn only when something in it changes.
- A screen is drawn a little larger than it appears, not at 1920 pixels.

### 8.3 Light

The layers of light are stored apart (section 7.3) and added on the graphics chip into one map per group of surfaces. At night the page sends the mean color of each display up to five times a second; the glow around the displays and the light lines follow it.

### 8.4 Where the settings live

- `settings.vehicleView` in the project: vehicle, side of the driver, displays, their sizes in millimeters. A car that takes only a smaller display shows it smaller; the project keeps the size.
- Seat, eyes, light and the trim of each car are kept on the computer: they are how a person looks, not what the vehicle is.

The addition is optional, so the format version stays 1, and version 1.0 keeps it when it saves (spec 04 § 4.5). 1.0 lists it as an unknown setting in the Problems panel.

### 8.5 Nothing goes into the car

The cabin is part of the editor's build only. Bundles, packages and kits leave the setting out.

### 8.6 Speed on the development laptop (Intel graphics)

| | Target | Measured |
|---|---|---|
| View stands still, both displays running | 60 frames per second | 110 to 140 (of the 144 the screen shows) |
| Looking around | at least 30 pictures per second | about 45 (20 to 21 ms for a cabin picture in all three cars, both displays running) |
| Loading the cabin | under 2 s | 1 to 3 s; 4 to 7 s the first time after the app was started. Another car: about 3 s the first time, then 1 s. Another light: 2 s the first time, then 0.3 s |

With stages of 1114 × 664 and 1464 × 846. On the Intel graphics the time follows the triangles, not the pixels: it helps most to skip what is behind the camera and to use fewer triangles where nobody looks.

## 9. Numbers from the driver's seat

Shown in the panel beside the picture and, when a limit is crossed for an average driver, in the Problems panel as info:

| Check | How | Limit |
|---|---|---|
| Hidden by the wheel | The cabin drawn from the eyes, read where the glass of the display is open; the hidden area is drawn on the flat design | None fixed; shown in percent for short, average and tall drivers |
| Size of texts as seen | Height of a capital letter as an angle | 12 arcminutes at least, 16 acceptable, 20 recommended (ISO 15008) |
| Looking down | Angle from the eyes to the middle of the display | 30° (US driver distraction guidelines). Cars only: on two wheels one looks down 40 to 50°, and no limit was found; there the value is only shown |
| Daylight | Brightness of the display against the reflection of the sky | Shown as a contrast ratio, later |

Values of the SUV (721 mm): 12.3 in 2 / 3 / 7 %, 14 in 9 / 12 / 17 %. Of the coupe (724 mm): 12.3 in 0 / 3 / 8 %, 14 in 2 / 9 / 16 %. Smaller clusters: at most 2 %.

Values of the sedan (732 mm from the average eyes):

| Cluster | Hidden, short / average / tall | Font size for 12 / 16 / 20 arcminutes |
|---|---|---|
| 7 in, 800 × 480 | 0 / 0 / 0 % | 20 / 27 / 33 px |
| 10.25 in, 1920 × 720 | 0 / 0 / 0 % | 28 / 37 / 47 px |
| 12.3 in, 1920 × 720 | 1 / 2 / 5 % | 24 / 31 / 39 px |
| 14 in, 1920 × 720 | 4 / 7 / 13 % | - |

**Compared with rays calculated in Blender** (stage 4): what the app measures in its own picture of the cabin, against a grid of rays from the same eyes in Blender. Three cars, clusters of 12.3 and 14 inches, the largest usual center screen, short, average and tall drivers and the passenger: at most 0.4 percentage points apart. Examples in percent, app / Blender:

| | Short | Average | Tall | Passenger |
|---|---|---|---|---|
| Sedan, cluster 12.3 in | 0.7 / 0.8 | 1.8 / 1.8 | 5.1 / 5.0 | 24.5 / 24.1 |
| Sedan, center screen 15.4 in | 3.8 / 3.8 | 2.4 / 2.4 | 1.3 / 1.3 | 0 / 0 |
| SUV, cluster 14 in | 8.5 / 8.8 | 12.1 / 12.3 | 17.1 / 16.8 | - |
| Coupe, cluster 14 in | 1.7 / 1.7 | 8.7 / 8.9 | 16.3 / 16.2 | - |
| Coupe, center screen 10.1 in | 22.3 / 22.2 | 14.9 / 14.8 | 5.9 / 5.7 | 0 / 0 |

The limits for texts are quoted from articles about the standard. The standard itself is sold by ISO; it has to be read before the check is called by its name in the app.

## 10. Stages

| Stage | Result | Done when |
|---|---|---|
| 1. Sedan cabin | Eight pictures drawn by our engine: 7 inch only and both screens, driver and passenger, day and night | The three look gates have a yes; the numbers come from real cars; an average driver sees at least 95 % of a 12.3 inch cluster |
| 2. The view in HmiCraft | Switch in Play, live screens, touch, sizes, center screen on and off, seats, light, save picture | Works with the sedan and the concept projects at the target speed; all existing tests pass |
| 3. SUV and coupe | Two more cabins from the same modules, right-hand drive, three trims | Look gate 3 for each |
| 4. Numbers from the seat | Section 9, with the hidden area on the design | Compared with rays calculated in Blender |
| 5. Motorcycle and scooter | Two cockpits, rider and standing beside it | Numbers measured; look gates |
| 6. Three-wheeler | One cockpit, driver and passenger bench | Numbers measured; look gates |
| 7. Your own vehicle, and release | Own numbers, own GLB, a second project on a display, new templates (7 inch car cluster, three-wheeler cluster), spec and tutorial, version 1.1.0 | Release checks as for 1.0.1 |

The option can be used from stage 2 on. Each stage ends with something to look at and a decision. Stage 1 should take 2 to 3 hours of work plus the look checks: in the test, building took 2 s, light 45 s and four engine pictures 10 s, so a round of changes is a matter of minutes. The later stages get an estimate after stage 1.

## 11. Decisions

| Question | Proposal |
|---|---|
| First vehicle | Sedan, because SUV and coupe reuse its modules |
| Look of the first cabin | Black above and light gray below, calm, so that the screens stand out. Dark and cognac need only another color; wood and sport as trims in stage 3 |
| Where the cabins are | All in the normal download: from 18 MB to about 75 MB (13 to 14 MB per car, half of that expected for two and three wheels). With three cars the program has 48.5 MB instead of 15.7, with motorcycle and scooter 59.4 MB, with all six 59.1 MB, with own numbers 59.4 MB |
| Models | Our own scripts; no downloaded models |

## 12. Risks

| Risk | What reduces it |
|---|---|
| The cabin looks like a computer model | Look gates against the reference pictures before anything is built into the app; light calculated in Blender |
| Weak graphics are too slow with two rich screens | Standing view kept as a picture; screens drawn at the size they appear; measured in stage 2 |
| Wrong numbers give wrong advice | Numbers from at least three real vehicles; every value shown in the panel; no word like "certified" |
| The download gets large | Budget per cabin; if it passes 60 MB, the vehicles after the first three become a separate file. With five vehicles it was 59.4 MB. Room for the sixth came from the source maps, which a release does not need, and from faces nobody sees: 59.1 MB with all six, 59.4 MB after stage 7 |

## 13. Not in this plan

Head-up display on the windshield, passenger display, screens from pillar to pillar, curved displays, hands and people, driving through a world, virtual reality glasses, truck, bus, tractor and e-bike. The kit of parts leaves room for them; the head-up display would be the first addition, because HmiCraft already has a template for it.

## 14. Sources

- Sedan: US crash test reports [MD5303](https://nrd-static.nhtsa.dot.gov/reports/vehdb/v00000/v08000/v08035R001.pdf), [M20145100](https://nrd-static.nhtsa.dot.gov/reports/vehdb/v00000/v08300/v08321R001.pdf), [MC0200](https://nrd-static.nhtsa.dot.gov/reports/vehdb/v00000/v07400/v07478R001.pdf) and [YC5100](https://nrd-static.nhtsa.dot.gov/reports/vehdb/v00000/v07500/v07520R001.pdf), data sheet 3.
- SUV: US crash test reports [Q20190305](https://nrd-static.nhtsa.dot.gov/reports/vehdb/v10000/v10600/v10648R001.pdf), [M20150210](https://nrd-static.nhtsa.dot.gov/reports/vehdb/v00000/v09000/v09051R001.pdf), [M20215800](https://nrd-static.nhtsa.dot.gov/reports/vehdb/v10000/v11600/v11660R001.pdf), [FA0201](https://nrd-static.nhtsa.dot.gov/reports/vehdb/v00000/v06800/v06854R001.pdf) and [8806-NCAP-20](https://nrd-static.nhtsa.dot.gov/reports/vehdb/v00000/v06400/v06476R001.pdf).
- Coupe: US crash test reports [M20150219](https://nrd-static.nhtsa.dot.gov/reports/vehdb/v00000/v09000/v09059R001.pdf) and [MC0211](https://nrd-static.nhtsa.dot.gov/reports/vehdb/v00000/v07400/v07465R001.pdf).
- Eye points and seat backs: UN Regulation No. 125, as printed in [Australian Design Rule 93/00](https://www.legislation.gov.au/F2018L01521/asmade/2018-10-31/text/original/epub/OEBPS/document_1/document_1.html), paragraphs 5.2.2 and 5.4 with table IV.
- Riders: Lundin et al., [Quantifying rider posture variability in powered two- and three-wheelers](https://doi.org/10.1080/15389588.2024.2351607), Traffic Injury Prevention 25 (7), 2024, figure 7.
- Motorcycle mirrors: UN Regulation No. 81, as printed in [Australian Design Rule 14/02](https://www.legislation.gov.au/F2006L02663/2024-02-13/2024-02-13/text/original/epub/OEBPS/document_1/document_1.html), Appendix B, paragraphs 7.1 and 16.3.1.
- Looking down: [US Visual-Manual Driver Distraction Guidelines](https://www.govinfo.gov/content/pkg/FR-2013-04-26/html/2013-09883.htm), section V.C (30° for the side view, up to an eye height of 1,700 mm).
- Text size: ISO 15008:2017, quoted in [an audit of 2026](https://pmc.ncbi.nlm.nih.gov/articles/PMC13863505).
- Seat height and wheel: [summary of SAE J1100](https://engineeringcheatsheet.com/sae-j1100-motor-vehicle-dimensions/).
- Panels: [12.3 inch data sheet](https://www.data-modul.com/sites/default/files/products/HSD123JPW3-A10-specification-12047026.pdf), [7 inch panel, 800 × 480](https://unisystem.com/product/displays-lcd-tft/at070tn92-innolux-7-800x480-lcd-tft-display).
