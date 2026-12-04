import { normaliseStreamUrl } from '/Users/sanskritisharma/Desktop/Tredeva_pooja/backend/src/modules/temple-pujas/stream-url.js';
it('x', () => {
  for (const [u,k] of [['https://youtu.be/dQw4w9WgXcQ?autoplay=1&t=3','stream'],['https://youtube.com/watch?v=aBcDeFgHiJk&list=x','recording'],['https://youtu.be/aBcDeFgHiJk','recording'],['https://youtube.com/watch?v=aBcDeFgHiJk','recording']] as const)
    console.log(u, normaliseStreamUrl(u,k,{liveKitHost:null}));
});
