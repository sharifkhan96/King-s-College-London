[out:json][timeout:170][bbox:51.4945,-0.1245,51.5170,-0.0800];
(
way["building"];relation["building"];way["building:part"];relation["building:part"];
way["highway"];way["railway"="rail"];
way["natural"~"water|tree_row"];relation["natural"="water"];node["natural"="tree"];
way["leisure"~"park|garden|pitch"];relation["leisure"~"park|garden"];way["landuse"="grass"];
way["man_made"="bridge"];relation["man_made"="bridge"];
nwr["name"~"King's College|King’s College",i];nwr["operator"~"King's College|King’s College",i];
);
out geom;
