//Pulls in Electron's built-in tools, "app" controls the application lifecycyle (starting, quitting)
const {app, BrowserWindow} = require('electron');
// a built-in Node.js module for safely building file paths that work on any OS (Windows = /, Linux = \)
const path = require('path');

function createWindow(){
    //BrowswerWindow is the class used to create an actual (Window) OS window
    //Tells it to eventual load preload.js as a bridge script
    const window= new BrowserWindow({
        width: 500,
        length: 400,
        webPreferences: {
            //(Windows = /, Linux = \), path.join handles the difference
            preload: path.join(__dirname, 'preload.js'),
        },
    });

    //Tells the window what to actually display
    window.loadFile('index.html');
}

//Electron needs to finish its own internal starup b4 you're allowed to create windows (waits then calls func)
app.whenReady().then(() =>{
    createWindow();
});

//Quits the app when all windows close (except on macOS [not Windows] where apps kinda keep running)
app.on('window-all-closed', () => {
    if (process.platform !== 'darwin')
        app.quit();
});