unzip RCM_Hybrid_Project_Complete.zip -d Zen-Pro-Coding
cd Zen-Pro-Coding
printf "node_modules\ndist\n.output\n.tanstack\n.env.local\n" >> .gitignore
git init -b main
git add .
git commit -m "RCM hybrid upgrade"
git remote add origin https://github.com/amjadkhameed2/Zen-Pro-Coding.git
git push -u origin main
