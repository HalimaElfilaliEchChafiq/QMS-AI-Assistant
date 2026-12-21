---
id: CP-HSG-100
title: Production Control Plan for Housing HSG-100
doc_type: control_plan
criticality: medium
version: "5"
effective: 2026-05-12
owner: Process Engineer, Machining
site: Riverton plant
---

# CP-HSG-100 Production Control Plan for Housing HSG-100

Part: aluminium housing HSG-100, customer Northwind Motors. Control plan type: production. Core team: process engineering, quality, production, maintenance.

## 1 Control plan table

| Step | Operation | Characteristic | Specification | Method | Sample | Frequency | Reaction plan |
|---|---|---|---|---|---|---|---|
| 10 | Casting receiving | Porosity grade | Grade 2 maximum per customer standard | X-ray, supplier certificate | 2 parts | Each lot | Quarantine lot, notify supplier |
| 20 | Rough milling MC-04 | Face flatness | 0.05 mm | CMM | 1 part | Each shift and tool change | Stop machine, adjust, check last 20 parts |
| 30 | Finish boring MC-07 | Main bore diameter (SC) | 42.000 +0.025/0 mm | Air gauge, WI-MCH-014 | 1 part | 1 in 20, SPC chart | WI-MCH-014 section 5 |
| 40 | Drilling and tapping MC-07 | Thread M8 presence and depth | 100 percent present, 16 mm minimum | Automatic probe | 100 percent | Every part | Machine stops, part to red box |
| 50 | Washing | Residual particles | 0.6 mg per part maximum | Gravimetric analysis | 1 part | Weekly | Quarantine week's production, 8D |
| 60 | Leak test LT-02 | Leak rate (CC) | 2.0 cm3/min maximum at 1.5 bar | Pressure decay tester | 100 percent | Every part | Automatic reject, daily check with master leak |
| 70 | Laser marking | Data matrix readability | Grade B minimum | Vision system | 100 percent | Every part | Re-mark, scrap if unreadable |
| 80 | Final inspection and packing | Visual defects | Per boundary samples | Visual, attribute gauge | 100 percent | Every part | Red box, sort lot |

## 2 Special characteristics
SC marks a significant characteristic and CC a critical characteristic agreed with Northwind Motors. The leak rate is the only critical characteristic of HSG-100.

## 3 Leak tester daily verification
At the start of every shift the leak tester LT-02 is verified with the reject master (calibrated leak of 2.5 cm3/min) and the good master. Both results are recorded. If the reject master is not rejected, all parts since the last good verification are re-tested.
