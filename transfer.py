import shutil

source = r"E:\Users\joModes\Downloads\Extention"
destination = r"C:\exte"

shutil.copytree(source, destination, dirs_exist_ok=True)

print("Copied successfully!")
