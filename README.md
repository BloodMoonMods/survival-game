# Last Rot

A 3D survival game for the desktop, built with [Electron](https://www.electronjs.org/) and [Three.js](https://threejs.org/).

Gather wood and stone, keep your hunger and thirst up, build a campfire, and survive the nights while rotters come for you.

## Run it

Requires [Node.js](https://nodejs.org/) (LTS or newer).

```powershell
npm install
npm start
```

## Controls

| Key / Mouse | Action |
| --- | --- |
| W A S D | Move |
| Shift | Sprint (uses more food and water) |
| Space | Jump |
| Mouse | Look around |
| Left click | Attack, chop trees, mine rocks, pick berries |
| Right click | Place a campfire (after crafting one) |
| F | Drink at the pond, or eat a berry |
| E | Open crafting |
| 1 / 2 / 3 | Hands / Axe / Pickaxe |
| Esc | Pause menu |

## How to play

- **Trees** give wood. An axe chops them three times faster.
- **Rocks** give stone, but you need a pickaxe to break them.
- **Berry bushes** give berries and grow back after a while.
- **Hunger and thirst** drain over time. Drink at the pond (press F next to it) and eat berries to refill them. If either hits zero, your health drains.
- **Night** brings rotters. Stay close to a campfire to warm up and keep them away.
- **Saving:** the game autosaves every 30 seconds and when you pause. Use "Continue" on the main menu to resume.

## Project layout

```
main.js        Electron main process (creates the window)
index.html     UI markup and styles (HUD, menus, crafting)
game.js        Game logic: world generation, player, enemies, survival stats, saving
package.json   Dependencies and the start script
```

## License

MIT
