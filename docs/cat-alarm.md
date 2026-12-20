# Cat alarm

When the Tapo C120GP camera sees motion, an IFTTT applet
(**Cat is back: turn LightSmall blue**, https://ifttt.ai/applets/XPqS9uaz)
turns the small living-room Govee lamp (SmartThings name `LightSmall`) **blue**:
SmartThings "Change color", hue `67`, saturation `100`. About 33 IFTTT credits per run.

The signal is blue, not red, so setting that lamp red by hand no longer
looks like the cat coming home.

## On the dashboard

Lights card, row **🐱 Cat alert lamp**:

- the menu picks which lamp the applet colours (saved as `ana_cat_lamp`; default is the lamp whose name contains "small");
- the **On / Off** button switches the alarm (saved as `ana_cat_alarm`, `'1'` = on). It is **off by default**.

While the alarm is on and that lamp is blue, a **🐱 Cat is back** pop-up shows,
with a button that puts the lamp back to warm white. With the alarm off,
the lamp can be any colour and no pop-up appears.

The button only controls the dashboard pop-up. The IFTTT applet still turns
the lamp blue on motion; pause the applet in IFTTT if you also want the lamp left alone.
