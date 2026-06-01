import json
import sys
import os
import pyproj

def transform_coords(coords, transformer):
    if len(coords) == 2 and isinstance(coords[0], (int, float)) and isinstance(coords[1], (int, float)):
        lon, lat = transformer.transform(coords[0], coords[1])
        return [round(lon, 6), round(lat, 6)]
    else:
        return [transform_coords(c, transformer) for c in coords]

def main():
    input_path = "songpa_landuse_final.geojson"
    backup_path = "songpa_landuse_original.geojson"
    
    if not os.path.exists(input_path):
        print(f"Error: {input_path} not found.")
        sys.exit(1)
        
    print(f"Reading {input_path}...")
    with open(input_path, "r", encoding="utf-8") as f:
        data = json.load(f)
        
    print("Initializing coordinate transformer (EPSG:5186 -> EPSG:4326)...")
    transformer = pyproj.Transformer.from_crs("EPSG:5186", "EPSG:4326", always_xy=True)
    
    features = data.get("features", [])
    total_features = len(features)
    print(f"Total features to process: {total_features}")
    
    for i, feature in enumerate(features):
        geom = feature.get("geometry")
        if geom:
            coords = geom.get("coordinates")
            if coords:
                geom["coordinates"] = transform_coords(coords, transformer)
        if i > 0 and i % 5000 == 0:
            print(f"Processed {i}/{total_features} features...")
            
    # Backup original file if not already backed up
    if not os.path.exists(backup_path):
        print(f"Creating backup of original at {backup_path}...")
        os.rename(input_path, backup_path)
    else:
        print(f"Backup already exists at {backup_path}. Overwriting {input_path} directly.")
        
    print(f"Saving reprojected and optimized geojson to {input_path}...")
    with open(input_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
        
    print("Conversion complete successfully!")

if __name__ == "__main__":
    main()
