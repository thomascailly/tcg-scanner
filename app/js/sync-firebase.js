// Adaptateur de synchronisation par compte (À BRANCHER pour la version Play Store).
//
// Pourquoi Firebase : connexion Google en un geste sur Android, base Firestore gratuite à cette
// échelle (un classeur = un document de quelques dizaines de ko), et le même SDK fonctionne dans
// l'appli web et dans l'appli Capacitor (ou via @capacitor-firebase/authentication en natif).
//
// Étapes :
//  1. Créer un projet sur console.firebase.google.com, activer Authentication > Google et Firestore.
//  2. Coller la configuration web du projet dans FIREBASE_CONFIG ci-dessous.
//  3. Règles Firestore : chaque utilisateur ne lit et n'écrit que ses propres classeurs
//       match /users/{uid}/binders/{id} { allow read, write: if request.auth.uid == uid; }
//  4. Dans app.js : import { firebaseSync } from './sync-firebase.js' ; sync.use(await firebaseSync())
//  5. Ajouter la suppression du compte dans les réglages : Google Play l'exige pour toute appli
//     qui permet de créer un compte (dans l'appli et via une page web).
//
// Interface attendue par store.js : { name, signIn(), signOut(), user(), push(binders), pull() }

export const FIREBASE_CONFIG = null   // { apiKey: '…', authDomain: '…', projectId: '…', appId: '…' }

export async function firebaseSync() {
	if (!FIREBASE_CONFIG) throw new Error('Configuration Firebase manquante')
	const v = '11.0.2'
	const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${v}/firebase-app.js`)
	const { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } = await import(`https://www.gstatic.com/firebasejs/${v}/firebase-auth.js`)
	const { getFirestore, collection, doc, getDocs, writeBatch } = await import(`https://www.gstatic.com/firebasejs/${v}/firebase-firestore.js`)
	const app = initializeApp(FIREBASE_CONFIG)
	const auth = getAuth(app), fs = getFirestore(app)
	let current = null
	onAuthStateChanged(auth, (u) => { current = u })
	return {
		name: 'firebase',
		user: () => current,
		signIn: () => signInWithPopup(auth, new GoogleAuthProvider()),
		signOut: () => signOut(auth),
		async push(binders) {
			const batch = writeBatch(fs)
			for (const b of binders) batch.set(doc(fs, 'users', current.uid, 'binders', b.id), b)
			await batch.commit()
		},
		async pull() {
			const snap = await getDocs(collection(fs, 'users', current.uid, 'binders'))
			return snap.docs.map((d) => d.data())
		},
	}
}
