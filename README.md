# King's campuses in 3D

A true-scale 3D model of King's College London that runs in a browser. It covers 3.05 x 2.4 km of central London, with the Strand, Waterloo, Guy's and St Thomas' campuses. You can walk, cycle or take a cab between them, and go inside the buildings.

This is an unofficial student project. It is not made or endorsed by King's College London.

![A cab following directions beside the Strand campus](docs/cab.jpg)

| | |
|---|---|
| ![The Maughan Library entrance and information board](docs/library.jpg) | ![Inside the Great Hall](docs/great-hall.jpg) |

## Why I made this

I wanted to explore the King's campuses properly: where the buildings are, how they connect, and how to get from one to the next. King's is spread across central London, and a flat map doesn't show what a street, an entrance or a corridor will look like when you get there. I built this to help me find my way around, and I hope it helps other students do the same.

## Run it

    cd web && python3 -m http.server 8000     # then open http://localhost:8000

There is nothing to install. It must be served; opening index.html directly will not load the data.

## What you can do

- **Fly, walk, cycle or take a cab.** Each way of travelling has its own controls and speed.
- **Go inside 31 campus buildings**, use the lifts and stairs, and go straight from one building to the next where they connect.
- **Get directions** to a building or a room, with distance, time and turns. You can follow the route yourself or be taken along it.
- **Read the signs**: street names, campus banners, named entrances, information boards, landmark plaques, room signs, floor directories and direction signs in corridors.
- **Find out what things are**: what a building is for, its history and its address, with links to the sources.
- **Search** buildings, rooms and landmarks, and show nearby places.
- Change the time of day, turn on rain, take the campus tour, or save a picture.

| | Keys |
|---|---|
| Walk | WASD or arrows, Shift to run, drag to look |
| Cycle or cab | W to go, S to brake or reverse, A and D to steer |
| Doors, lifts, links | E |
| Leave | Esc |

On a phone, use the on-screen arrows and buttons.

## What is real and what is not

| Real | Generated or approximate |
|---|---|
| Building outlines, heights, roofs, ground levels, bridges | Windows, paving and most wall colours |
| Most tree positions, street names, landmarks | Positions of banners, boards, signs and door canopies |
| Room layouts of the King's Building, Strand Building and Maughan Library, traced from King's published floor plans | Furniture and decoration in every building |
| | Room layouts of the other 28 buildings. The app labels them "Illustrative layout" |

The King's Building ground floor plan dates from 2011, and some Maughan room numbers were read from drawings by eye, so check anything important against [King's own pages](https://www.kcl.ac.uk/visit). Do not use this for emergency exits or step-free planning. One-way streets and traffic rules are not modelled, and times are estimates.

## Rebuild the data

    python3 -m venv .venv && .venv/bin/pip install -r pipeline/requirements.txt
    bash pipeline/fetch.sh raw
    P=.venv/bin/python
    $P pipeline/build.py raw/area.json raw/lidar web/data        # city, about 1 minute
    $P pipeline/interiors.py raw/area.json raw/plans web/data    # building interiors
    $P pipeline/streets.py raw/area.json web/data                # street signs, after build.py
    $P pipeline/nearby.py raw/nearby.json web/data               # cafes, stations and so on
    $P pipeline/facts.py raw/area.json web/data                  # Wikipedia summaries, slow on purpose

## How it works

- `pipeline/` turns open data into the files in `web/data`. `build.py` fits roof planes to the 1 m laser survey inside each building outline. `interiors.py` traces the published floor plans, and generates layouts where there is none.
- `web/app.js` is the viewer: modes, search, cards and directions.
- `web/inside.js` draws interiors, `travel.js` finds routes and draws the vehicles, `signs.js` makes the street furniture, and `info.js` holds the written descriptions and their sources.

It uses Three.js with no build step.

## Credits

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. The derived map data in `web/data` is available under the same licence.
- Heights © Environment Agency copyright and/or database right 2022, [Open Government Licence v3](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).
- Landmark summaries from Wikipedia, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Each card links to its article.
- Layouts of three buildings are traced from floor plans published by King's College London, which holds the rights to them. The plans themselves are not included.
- Three.js, MIT.

## Licence

The code is under the [MIT licence](LICENSE). Map data, heights, Wikipedia text and the traced floor plans have their own terms, listed in [DATA-LICENSES.md](DATA-LICENSES.md).
