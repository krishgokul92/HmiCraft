# Tutorial: your screens inside a vehicle

Play can show your running screens in a cabin of real size, seen from the eyes of the driver. This tutorial goes through it with a template, then with a vehicle of your own. It takes about 20 minutes. What every part does in detail is in the spec ([07 § 7.15](../spec/07-editor-ux.md#715-play-mode)).

![Play in the view In vehicle: the running screens in an SUV, and the panel beside them](../images/vehicle-play.webp)

**Bold** text is a label you see in the editor.

## 1. The first look

1. On the start page, open **Templates**, choose **Compact cluster** and create the project. It is made for a 7 inch display of a small car.
2. Press `F5` to play it, then choose **In vehicle** in the toolbar above it. The cluster runs in the dashboard of a sedan, in its real size.
3. Look around: drag beside the display to turn your head. The wheel of the mouse narrows the view, a double click goes back.
4. Point at the display and hold `Z` to look closer. Tap the card on the right of the cluster: it still works.
5. **Passenger** in the toolbar changes the seat. In the panel beside the picture, **Light** changes between day, dusk and night, and **Trim** the colors.

If the panel is not there, **Vehicle…** in the toolbar shows it.

## 2. Vehicle and displays

1. **Type** changes the vehicle: sedan, SUV, coupe, motorcycle, scooter or three-wheeler. **Driver sits** puts the driver of a car on the other side.
2. **Instrument cluster › Size** has the common panels. A screen that was designed for another shape is stretched as on the real panel, and the panel says by how much. **Other size…** takes the visible area in millimeters from a data sheet. The number of inches alone is not enough.
3. **Center screen** switches the second display on. **Shows** says which screen of your project runs on it.

Vehicle, displays and sizes are saved in your project. Seat, light and colors stay on your computer.

## 3. Can it be read?

**Seen from the driver's seat** says for each display how far away it is, how far one looks down to it, and how much of it the steering wheel hides, for short, average and tall drivers. **Font size** says how large letters have to be on it.

Texts that are hard to read are listed below. Point at one to see it outlined; click it to see it in the Inspector. What is too small for an average driver is also in the **Problems** panel, where a click takes you to the text in your design.

Try it: go back to the design, make a text of the cluster 20 px, and play again. It is now on the list, with the size it needs.

> These numbers are a design aid. They do not replace the measurements and the approval of a vehicle maker.

## 4. Two projects in one car

Cluster and center screen are often two projects, even of two teams.

1. Switch **Center screen** on.
2. Under **Shows**, choose **A screen of another project…** and then one of the projects you opened before, or **Another folder…**.
3. Both run now. Data fields with the same name and type, such as `data.vehicle.speed`, have the same value on both displays. The project in the editor gives it, and what one display changes reaches the other.

When the other project is saved, in another window or by another person, the view starts again with the new version.

## 5. The numbers of your own vehicle

The built-in cabins have the seat, wheel and display positions of real vehicles. For your own vehicle, take those from its package data.

1. Choose the type that comes closest, and switch **Own numbers** on. The table starts with the numbers of the chosen vehicle.
2. Choose what your numbers are measured from:
   - **Eyes:** from the eyes of an average driver, forward and down to the middle of each part.
   - **Seat:** from the seat reference point (SgRP or H-point), forward and up. Type in the angle of the seat back as well: it says where the eyes are.
3. Type in the cluster, the wheel and the center screen: position, tilt, and the diameter of the wheel.

The cabin follows, and so do the numbers of section 3. If the cabin has no room for something, a note says how far it is from its place. On a motorcycle, a scooter or a three-wheeler only the place of the display in front of the eyes is asked.

## 6. Your own cabin model

A 3D model of your own cabin can be used too. It has to be a **GLB** file in **meters**, and its nodes need these names:

| Name | What it is |
|---|---|
| `ClusterDisplay` | A flat surface of the size of the cluster's visible area |
| `CenterDisplay` | The same for the center screen (optional) |
| `DriverEye` | An empty node where the eyes of an average driver are (optional) |
| `PassengerEye` | The same for a passenger (optional) |

In Blender: name the plane of the display in the outliner, add an **Empty** at the eyes, apply the scale, and export with **File › Export › glTF 2.0** as **glTF Binary (.glb)** with **+Y Up**.

1. Under **Type**, choose **Your own model…** and pick the file. HmiCraft copies it into the folder `design/cabin` of your project.
2. The displays have the size of their surfaces, so there is no size to choose.
3. Without a `DriverEye` the eyes are where they are in a sedan. Switch **Place of the eyes** on to change that.

If something is wrong with the model, a message says what: a missing name, a model in millimeters, a display that is not flat.

The folder [samples/own-cabin](../../samples/own-cabin) has an example, the cockpit of a delivery van, and the Blender script that makes it.

HmiCraft lights your model with the street around it. The built-in cabins look richer, because their light was calculated in advance. The model never goes into a kit or an export.

## 7. A picture for a presentation

**Save picture…** at the end of the panel writes what you see as a PNG of 3840 × 2160.
